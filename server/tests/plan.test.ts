import { afterEach, it, expect, vi } from "vitest";
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from "jose";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mountPlan, getPlan, planAnswer } from "../src/services/chatgpt.js";

afterEach(() => vi.unstubAllGlobals());
it("binds consent to the browser, verifies a signed ID token and rejects replay", async () => {
  const root = mkdtempSync(join(tmpdir(), "plan-"));
  const file = join(root, "registration.json");
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
  const app = express();
  mountPlan(app, file, keys);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    const base = "http://127.0.0.1:" + address.port + "/api/plan/";
    const direct = fetch;
    const headers = { Origin: "http://127.0.0.1:5173", "X-AusBank": "plan" };
    const start = await direct(base + "start", { method: "POST", headers });
    const cookie = start.headers.get("set-cookie")!.split(";")[0];
    const params = new URL((await start.json()).url).searchParams;
    const token = await new SignJWT({ nonce: params.get("nonce") })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer("https://auth.openai.com")
      .setAudience("test-client")
      .setSubject("test-owner")
      .setExpirationTime("1h")
      .sign(privateKey);
    let validPKCE = false;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/models")) return Response.json({ models: [{ slug: "demo", visibility: "list" }] });
      const verifier = (init.body as URLSearchParams).get("code_verifier")!;
      validPKCE = createHash("sha256").update(verifier).digest("base64url") === params.get("code_challenge");
      return Response.json({
        id_token: token,
        access_token: "temporary-token",
        scope: params.get("scope"),
        expires_in: 600
      });
    });
    const callback = base + "callback?client_id=test-client&code=test&state=" + params.get("state");
    const options = { redirect: "manual" as const, headers: { cookie } };
    expect((await direct(callback + "x", options)).status).toBe(400);
    const completed = await direct(callback, options);
    expect(validPKCE).toBe(true);
    expect(completed.headers.get("location")).toContain("ready");
    expect((await direct(callback, options)).status).toBe(400);
    const session = completed.headers
      .getSetCookie()
      .find((c) => c.startsWith("ausplan="))!
      .split(";")[0];
    expect(getPlan(session)?.model).toBe("demo");
    expect(readFileSync(file, "utf8")).not.toContain("temporary-token");
    await direct(base + "disconnect", { method: "POST", headers: { ...headers, cookie: session } });
    expect(getPlan(session)).toBeUndefined();
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
it("runs the Agents SDK with streamed plan inference and storage disabled", async () => {
  let request: any;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    request = JSON.parse(String(init.body));
    const output = [
      {
        type: "message",
        role: "assistant",
        id: "msg_1",
        status: "completed",
        content: [{ type: "output_text", text: "Checked", annotations: [] }]
      }
    ];
    const events = [
      {
        type: "response.output_text.delta",
        delta: "Checked",
        item_id: "msg_1",
        output_index: 0,
        content_index: 0
      },
      {
        type: "response.completed",
        response: {
          id: "resp_1",
          status: "completed",
          output,
          model: "demo",
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
        }
      }
    ];
    return new Response(events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), {
      headers: { "Content-Type": "text/event-stream" }
    });
  });
  let answer = "";
  for await (const chunk of planAnswer({ token: "fake", model: "demo", expires: Date.now() + 60000 }, [
    { role: "system", content: "Read only" },
    { role: "user", content: "Review" }
  ]))
    answer += chunk;
  expect(request).toMatchObject({ store: false, stream: true, model: "demo", instructions: "Read only" });
  expect(answer).toBe("Checked");
});
