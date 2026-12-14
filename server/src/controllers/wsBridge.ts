import { getPlan } from "../services/chatgpt.js";
import http from "node:http";
import { URL } from "node:url";
import { WebSocketServer } from "ws";
import type { AppSettings } from "../config/settings.js";
import type { AppDatabase } from "../models/database.js";
import { ClientTokenService } from "../services/clientTokenService.js";
import { parseInboundFrame } from "../services/frameValidation.js";
import { runAgent } from "../services/agentService.js";
import { constantTimeEqual } from "../utils/security.js";
import { logger } from "../utils/logger.js";

export type WebSocketBridgeDependencies = {
  clientTokenService: ClientTokenService;
  database: AppDatabase;
  settings: AppSettings;
};

const maxMessagesPerMinute = 20;

export function attachWebSocketBridge(
  server: http.Server,
  dependencies: WebSocketBridgeDependencies
): WebSocketServer {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 16384 });

  server.on("upgrade", (request, socket, head) => {
    if (
      !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(request.headers.host ?? "") ||
      (request.headers.origin && request.headers.origin !== "http://" + request.headers.host)
    )
      return socket.destroy();
    const requestUrl = new URL(request.url ?? "", `http://${request.headers.host ?? "127.0.0.1"}`);

    if (requestUrl.pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    const token = requestUrl.searchParams.get("token") ?? "";

    if (!isAllowedToken(token, dependencies)) {
      logger.warn("ws.rejected", { reason: "invalid token" });
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit("connection", webSocket, request);
    });
  });

  const rateLimit = createRateLimit();
  webSocketServer.on("connection", (webSocket, request) => {
    let busy = false;
    logger.info("ws.connected", {});

    webSocket.on("message", async (rawMessage) => {
      if (busy) {
        webSocket.send(JSON.stringify({ type: "error", message: "A request is already running." }));
        return;
      }
      try {
        if (!rateLimit.take()) {
          logger.warn("ws.rateLimited", {});
          webSocket.send(JSON.stringify({ type: "error", message: "Rate limit exceeded." }));
          return;
        }

        busy = true;
        const frame = parseInboundFrame(rawMessage.toString("utf8"));

        for await (const agentFrame of runAgent(
          dependencies.database,
          dependencies.settings,
          frame,
          getPlan(request.headers.cookie),
          step=>webSocket.send(JSON.stringify(step))
        )) {
          webSocket.send(JSON.stringify(agentFrame));
        }
      } catch (error) {
        const message = "Could not run this request. Check the input and provider in Settings.";
        logger.error("ws.error", { errorMessage: message });
        webSocket.send(JSON.stringify({ type: "error", message }));
      } finally {
        busy = false;
      }
    });
  });

  return webSocketServer;
}

function isAllowedToken(token: string, dependencies: WebSocketBridgeDependencies): boolean {
  if (dependencies.clientTokenService.consumeToken(token)) {
    return true;
  }

  return constantTimeEqual(token, dependencies.settings.bridgeAuthToken);
}

function createRateLimit(): { take: () => boolean } {
  let remaining = maxMessagesPerMinute;
  let resetAt = Date.now() + 60_000;

  return {
    take: () => {
      const now = Date.now();

      if (now > resetAt) {
        remaining = maxMessagesPerMinute;
        resetAt = now + 60_000;
      }

      if (remaining <= 0) {
        return false;
      }

      remaining -= 1;
      return true;
    }
  };
}
