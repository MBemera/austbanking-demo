import fs from "node:fs";
import path from "node:path";

// Single diagnostic log for the whole server process.
// Every entry is one JSON line so logs are greppable and machine-parseable.
// The logger also echoes to the original terminal so `npm run dev` still shows output.
export type LogLevel = "debug" | "info" | "warn" | "error";

type LogContext = Record<string, unknown>;

const originalConsole = {
  debug: console.debug.bind(console),
  error: console.error.bind(console),
  info: console.info.bind(console),
  log: console.log.bind(console),
  warn: console.warn.bind(console)
};

const logFilePath = resolveLogFilePath();
const logStream = openLogStream(logFilePath);

export function flushLog(): Promise<void> {
  return new Promise((resolve,reject) => logStream.write("", error => error ? reject(error) : resolve()));
}

export function getLogFilePath(): string {
  return logFilePath;
}

export const logger = {
  debug: (message: string, context?: LogContext) => writeEntry("debug", message, context),
  info: (message: string, context?: LogContext) => writeEntry("info", message, context),
  warn: (message: string, context?: LogContext) => writeEntry("warn", message, context),
  error: (message: string, context?: LogContext) => writeEntry("error", message, context)
};

// Routes console.*, uncaught errors, rejections and warnings into the log file.
// Call this once, as early as possible in process startup.
export function installProcessLogging(): void {
  console.log = (...args: unknown[]) => writeConsole("info", args);
  console.info = (...args: unknown[]) => writeConsole("info", args);
  console.debug = (...args: unknown[]) => writeConsole("debug", args);
  console.warn = (...args: unknown[]) => writeConsole("warn", args);
  console.error = (...args: unknown[]) => writeConsole("error", args);

  process.on("uncaughtException", (error) => {
    writeEntry("error", "uncaughtException", errorToContext(error));
  });

  process.on("unhandledRejection", (reason) => {
    writeEntry("error", "unhandledRejection", errorToContext(reason));
  });

  process.on("warning", (warning) => {
    writeEntry("warn", "processWarning", errorToContext(warning));
  });

  logger.info("Diagnostic logging started", { logFilePath, pid: process.pid });
}

function writeEntry(level: LogLevel, message: string, context?: LogContext): void {
  const entry = {
    time: new Date().toISOString(),
    level,
    message,
    ...context
  };
  const line = `${JSON.stringify(entry)}\n`;

  logStream.write(line);
  echoToTerminal(level, line);
}

function writeConsole(level: LogLevel, args: unknown[]): void {
  writeEntry(level, args.map(formatConsoleArgument).join(" "), { source: "console" });
}

function echoToTerminal(level: LogLevel, line: string): void {
  const trimmedLine = line.trimEnd();

  if (level === "error") {
    originalConsole.error(trimmedLine);
    return;
  }

  if (level === "warn") {
    originalConsole.warn(trimmedLine);
    return;
  }

  originalConsole.log(trimmedLine);
}

function formatConsoleArgument(argument: unknown): string {
  if (typeof argument === "string") {
    return argument;
  }

  if (argument instanceof Error) {
    return `${argument.name}: ${argument.message}`;
  }

  try {
    return JSON.stringify(argument);
  } catch {
    return String(argument);
  }
}

function errorToContext(value: unknown): LogContext {
  if (value instanceof Error) {
    return { errorName: value.name, errorMessage: value.message, stack: value.stack };
  }

  return { error: String(value) };
}

function resolveLogFilePath(): string {
  const configuredFile = process.env.LOG_FILE;

  if (configuredFile) {
    return path.resolve(process.cwd(), configuredFile);
  }

  const logDirectory = process.env.LOG_DIR
    ? path.resolve(process.cwd(), process.env.LOG_DIR)
    : path.resolve(process.cwd(), "logs");

  return path.join(logDirectory, "server.log");
}

function openLogStream(filePath: string): fs.WriteStream {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  return fs.createWriteStream(filePath, { flags: "a" });
}
