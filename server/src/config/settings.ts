import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export type AppSettings = {
  localChat?: boolean;
  allowModelSimulation: boolean;
  bridgeAuthToken: string;
  databasePath: string;
  httpHost: string;
  httpPort: number;
  openRouterApiKey: string;
  openRouterBaseUrl: string;
  openRouterModel: string;
  openRouterProvider: {
    allow_fallbacks: boolean;
    data_collection: "allow" | "deny";
    require_parameters: boolean;
    zdr: boolean;
  };
  settingsFileMode: string;
};

const placeholderBridgeToken = "replace-with-a-long-random-local-token";

// z.coerce.boolean() treats any non-empty string (including "false") as true,
// which silently inverts security flags. Booleans are parsed strictly instead.
function booleanFlag(defaultValue: boolean) {
  return z
    .string()
    .optional()
    .transform((value, context) => parseBooleanFlag(value, defaultValue, context));
}

function parseBooleanFlag(value: string | undefined, defaultValue: boolean, context: z.RefinementCtx): boolean {
  if (value === undefined || value.trim() === "") {
    return defaultValue;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === "true" || normalized === "1" || normalized === "yes") {
    return true;
  }

  if (normalized === "false" || normalized === "0" || normalized === "no") {
    return false;
  }

  context.addIssue({
    code: z.ZodIssueCode.custom,
    message: `must be true or false, received "${value}"`
  });
  return z.NEVER;
}

const settingsSchema = z.object({
  LOCAL_CHAT: booleanFlag(false),
  ALLOW_MODEL_SIMULATION: booleanFlag(false),
  BRIDGE_AUTH_TOKEN: z.string().min(24),
  DATABASE_PATH: z.string().min(1).default("data/support-copilot.sqlite"),
  HTTP_HOST: z.string().min(1).default("127.0.0.1"),
  HTTP_PORT: z.coerce.number().int().min(1024).max(65535).default(8787),
  OPENROUTER_ALLOW_FALLBACKS: booleanFlag(false),
  OPENROUTER_API_KEY: z.string().default(""),
  OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
  OPENROUTER_DATA_COLLECTION: z.enum(["allow", "deny"]).default("deny"),
  OPENROUTER_MODEL: z.string().min(1).default("z-ai/glm-5.2"),
  OPENROUTER_REQUIRE_PARAMETERS: booleanFlag(true),
  OPENROUTER_ZDR: booleanFlag(true)
});

export function loadSettings(rootDirectory = process.cwd()): AppSettings {
  const settingsPath = path.join(rootDirectory, "secrets", "settings.env");
  const envPath = path.join(rootDirectory, ".env");
  const fileValues = {
    ...readEnvFile(settingsPath),
    ...readEnvFile(envPath)
  };
  const values = settingsSchema.parse({ ...fileValues, ...process.env });
  const settingsFileMode = readFileMode(settingsPath);

  if (settingsFileMode !== "missing" && settingsFileMode !== "600") {
    throw new Error(`secrets/settings.env must be chmod 600. Current mode: ${settingsFileMode}`);
  }

  if (!values.OPENROUTER_API_KEY && !values.ALLOW_MODEL_SIMULATION) {
    throw new Error("OPENROUTER_API_KEY is required unless ALLOW_MODEL_SIMULATION=true");
  }

  if (values.BRIDGE_AUTH_TOKEN === placeholderBridgeToken) {
    throw new Error(
      "BRIDGE_AUTH_TOKEN still uses the example placeholder. Generate one with: openssl rand -base64 32"
    );
  }

  return {
    localChat: values.LOCAL_CHAT,
    allowModelSimulation: values.ALLOW_MODEL_SIMULATION,
    bridgeAuthToken: values.BRIDGE_AUTH_TOKEN,
    databasePath: path.resolve(rootDirectory, values.DATABASE_PATH),
    httpHost: values.HTTP_HOST,
    httpPort: values.HTTP_PORT,
    openRouterApiKey: values.OPENROUTER_API_KEY,
    openRouterBaseUrl: values.OPENROUTER_BASE_URL.replace(/\/$/, ""),
    openRouterModel: values.OPENROUTER_MODEL,
    openRouterProvider: {
      allow_fallbacks: values.OPENROUTER_ALLOW_FALLBACKS,
      data_collection: values.OPENROUTER_DATA_COLLECTION,
      require_parameters: values.OPENROUTER_REQUIRE_PARAMETERS,
      zdr: values.OPENROUTER_ZDR
    },
    settingsFileMode
  };
}

export function readEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) {
    return {};
  }

  const content = fs.readFileSync(filePath, "utf8");
  const values: Record<string, string> = {};

  for (const line of content.split(/\r?\n/)) {
    const trimmedLine = line.trim();

    if (!trimmedLine || trimmedLine.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmedLine.indexOf("=");

    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmedLine.slice(0, separatorIndex).trim();
    const value = trimmedLine.slice(separatorIndex + 1).trim();
    values[key] = value;
  }

  return values;
}

function readFileMode(filePath: string): string {
  if (!fs.existsSync(filePath)) {
    return "missing";
  }

  const mode = fs.statSync(filePath).mode & 0o777;
  return mode.toString(8).padStart(3, "0");
}
