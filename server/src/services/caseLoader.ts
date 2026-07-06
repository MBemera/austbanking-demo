import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { AppDatabase } from "../models/database.js";
import type { SupportCase } from "../models/types.js";
import { redactSensitiveText } from "../utils/security.js";
import { upsertSupportCase } from "./repository.js";

// This file is the filesystem boundary for support cases.
// Case JSON files are treated as untrusted input: every file is schema-validated
// and every free-text field is redacted before it reaches the database or the model.
const caseFileSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  channel: z.string().min(1).max(80),
  productArea: z.string().min(1).max(80),
  severity: z.enum(["low", "medium", "high"]),
  status: z.string().min(1).max(40),
  summary: z.string().min(1).max(2_000),
  safeEvidence: z.string().min(1).max(2_000),
  accountId: z.string().min(1).max(64).optional()
});

export type CaseLoadResult = {
  loaded: SupportCase[];
  skipped: Array<{ file: string; reason: string }>;
};

export function loadCasesFromDisk(database: AppDatabase, rootDirectory = process.cwd()): CaseLoadResult {
  const casesDirectory = path.join(rootDirectory, "knowledge", "cases");
  const result: CaseLoadResult = { loaded: [], skipped: [] };

  if (!fs.existsSync(casesDirectory)) {
    return result;
  }

  const caseFiles = fs
    .readdirSync(casesDirectory)
    .filter((fileName) => fileName.endsWith(".json"))
    .sort();

  for (const fileName of caseFiles) {
    const filePath = path.join(casesDirectory, fileName);
    const supportCase = readAndValidateCase(filePath, rootDirectory, result, fileName);

    if (supportCase) {
      upsertSupportCase(database, supportCase);
      result.loaded.push(supportCase);
    }
  }

  return result;
}

function readAndValidateCase(
  filePath: string,
  rootDirectory: string,
  result: CaseLoadResult,
  fileName: string
): SupportCase | undefined {
  const parsed = parseCaseFile(filePath);

  if (!parsed.success) {
    result.skipped.push({ file: fileName, reason: parsed.reason });
    return undefined;
  }

  return {
    ...redactCaseFields(parsed.value),
    sourcePath: toRepositoryPath(rootDirectory, filePath)
  };
}

function parseCaseFile(filePath: string): { success: true; value: Omit<SupportCase, "sourcePath"> } | { success: false; reason: string } {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const validated = caseFileSchema.parse(raw);
    return { success: true, value: validated };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown parse error";
    return { success: false, reason };
  }
}

function redactCaseFields(supportCase: Omit<SupportCase, "sourcePath">): Omit<SupportCase, "sourcePath"> {
  return {
    ...supportCase,
    title: redactSensitiveText(supportCase.title).redactedText,
    summary: redactSensitiveText(supportCase.summary).redactedText,
    safeEvidence: redactSensitiveText(supportCase.safeEvidence).redactedText
  };
}

function toRepositoryPath(rootDirectory: string, filePath: string): string {
  return path.relative(rootDirectory, filePath).split(path.sep).join("/");
}
