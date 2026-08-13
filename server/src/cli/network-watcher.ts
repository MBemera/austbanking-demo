import { loadWatcherConfig } from "../watcher/config.js";
import { NetworkWatcher } from "../watcher/engine.js";
import { EnvSecretProvider, SecretProviderRegistry } from "../watcher/secrets.js";

const mode = process.argv[2] === "scan" ? "scan" : "daemon";
const configIndex = process.argv.indexOf("--config");
const configPath = configIndex >= 0 ? process.argv[configIndex + 1] : process.env.NETWORK_WATCHER_CONFIG ?? "watcher/watcher.yaml";
if (!configPath) throw new Error("Missing watcher config path");

const config = loadWatcherConfig(configPath);
const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
const watcher = new NetworkWatcher(config, secrets);

if (mode === "scan") {
  const incidents = await watcher.runOnce();
  console.log(`[network-watcher] scan complete, emitted ${incidents.length} incident(s)`);
} else {
  await watcher.start();
  console.log(`[network-watcher] daemon started with ${config.pollIntervalMs}ms polling`);
  const stop = () => { watcher.stop(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
