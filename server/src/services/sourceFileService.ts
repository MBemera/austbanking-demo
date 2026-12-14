import { redactSensitiveText } from "../utils/security.js";
import fs from "node:fs";
import path from "node:path";

const maxSourceFileBytes = 256 * 1024;

export type SourceFile = {
  content: string;
  path: string;
  sizeBytes: number;
};

export function readKnowledgeSourceFile(sourcePath: string, rootDirectory = process.cwd()): SourceFile {
  const resolvedPath = resolveKnowledgeSourcePath(sourcePath, rootDirectory);

  if (!fs.existsSync(resolvedPath)) {
    throw new Error("Source file not found");
  }

  if (!fs.realpathSync(resolvedPath).startsWith(path.resolve(rootDirectory,"knowledge")+path.sep)) throw Error("Invalid source");
  const stats = fs.statSync(resolvedPath);

  if (!stats.isFile()) {
    throw new Error("Source path is not a file");
  }

  if (stats.size > maxSourceFileBytes) {
    throw new Error("Source file is too large to open in the app");
  }

  return {
    content: redactSensitiveText(fs.readFileSync(resolvedPath, "utf8")).redactedText,
    path: toRepositoryPath(rootDirectory, resolvedPath),
    sizeBytes: stats.size
  };
}

function resolveKnowledgeSourcePath(sourcePath: string, rootDirectory: string): string {
  const normalizedPath = path.normalize(sourcePath);

  if (path.isAbsolute(normalizedPath) || normalizedPath.startsWith("..")) {
    throw new Error("Source path must be relative");
  }

  if (!normalizedPath.startsWith(`knowledge${path.sep}`) && normalizedPath !== "knowledge") {
    throw new Error("Source path must be under knowledge/");
  }

  const resolvedPath = path.resolve(rootDirectory, normalizedPath);
  const knowledgeRoot = path.resolve(rootDirectory, "knowledge");

  if (!resolvedPath.startsWith(`${knowledgeRoot}${path.sep}`)) {
    throw new Error("Source path must stay under knowledge/");
  }

  return resolvedPath;
}

function toRepositoryPath(rootDirectory: string, filePath: string): string {
  return path.relative(rootDirectory, filePath).split(path.sep).join("/");
}
