import fs from "node:fs";
import path from "node:path";

const settingsPath = path.resolve(process.cwd(), "secrets", "settings.env");

if (!fs.existsSync(settingsPath)) {
  throw new Error("secrets/settings.env does not exist. Copy .env.example or create the file first.");
}

fs.chmodSync(settingsPath, 0o600);
console.log("secrets/settings.env permissions set to 600");
