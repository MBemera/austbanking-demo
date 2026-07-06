import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../src/models/database.js";
import { businessProfile, formatBusinessProfile } from "../src/services/businessProfile.js";
import { searchKnowledgeArticles } from "../src/services/knowledgeSearch.js";
import { listKnowledgeArticles } from "../src/services/repository.js";
import { seedDatabase } from "../src/services/seedData.js";

describe("business profile", () => {
  it("exposes synthetic company stats and earnings", () => {
    expect(businessProfile.name).toContain("synthetic");
    expect(businessProfile.netProfitAfterTaxAud).toBe("1.87 billion");
    expect(businessProfile.totalAssetsAud).toBe("148.6 billion");
  });

  it("formats a readable profile block with earnings", () => {
    const formatted = formatBusinessProfile();

    expect(formatted).toContain("Net profit after tax");
    expect(formatted).toContain("Total assets: AUD 148.6 billion");
    expect(formatted).toContain("Return on equity");
  });
});

describe("business profile knowledge article", () => {
  let database: AppDatabase;
  let databasePath: string;

  beforeEach(() => {
    databasePath = path.join(os.tmpdir(), `support-copilot-${crypto.randomUUID()}.sqlite`);
    database = openDatabase(databasePath);
    seedDatabase(database);
  });

  afterEach(() => {
    database.close();
    fs.rmSync(databasePath, { force: true });
  });

  it("seeds the AusBank business profile article", () => {
    const article = listKnowledgeArticles(database).find((entry) => entry.id === "KB-BUS-001");

    expect(article?.domain).toBe("business");
    expect(article?.body).toContain("Net profit after tax");
  });

  it("surfaces the business article for a general business question with no case", () => {
    const results = searchKnowledgeArticles(database, "tell me about the business earnings and profit", undefined);

    expect(results.some((article) => article.id === "KB-BUS-001")).toBe(true);
  });
});
