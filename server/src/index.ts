import http from "node:http";
import { loadSettings } from "./config/settings.js";
import { createHttpApp } from "./controllers/httpRoutes.js";
import { attachWebSocketBridge } from "./controllers/wsBridge.js";
import { openDatabase } from "./models/database.js";
import { loadCasesFromDisk } from "./services/caseLoader.js";
import { ClientTokenService } from "./services/clientTokenService.js";
import { seedDatabase } from "./services/seedData.js";
import { getLogFilePath, installProcessLogging, logger } from "./utils/logger.js";

installProcessLogging();

const settings = loadSettings();
const database = openDatabase(settings.databasePath);
const clientTokenService = new ClientTokenService();

seedDatabase(database);

const caseLoad = loadCasesFromDisk(database);
logger.info("Loaded case files", { loaded: caseLoad.loaded.length });

for (const skippedCase of caseLoad.skipped) {
  logger.warn("Skipped case file", { file: skippedCase.file, reason: skippedCase.reason });
}

const app = createHttpApp({ clientTokenService, database, settings });
const stopThreads = app.locals.startThreads();
const server = http.createServer(app);

server.on("error", (error) => logger.error("HTTP server error", { errorMessage: error.message }));

attachWebSocketBridge(server, { clientTokenService, database, settings });

server.listen(settings.httpPort, settings.httpHost, () => {
  logger.info("Support Copilot API listening", {
    url: `http://${settings.httpHost}:${settings.httpPort}`,
    model: settings.openRouterModel,
    simulation: settings.allowModelSimulation && !settings.openRouterApiKey,
    logFile: getLogFilePath()
  });
});

let isShuttingDown = false;

function shutDown(signal: string): void {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  stopThreads();
  logger.info("Shutting down", { signal });

  server.close(() => {
    database.close();
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on("SIGINT", () => shutDown("SIGINT"));
process.on("SIGTERM", () => shutDown("SIGTERM"));
