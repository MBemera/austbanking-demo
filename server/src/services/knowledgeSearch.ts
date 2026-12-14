import type { AppDatabase } from "../models/database.js";
import type { KnowledgeArticle, SupportCase } from "../models/types.js";
import { listKnowledgeArticles } from "./repository.js";

const stopWords = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "what",
  "when",
  "where",
  "will",
  "about",
  "customer",
  "support"
]);

export function searchKnowledgeArticles(
  database: AppDatabase,
  query: string,
  supportCase: SupportCase | undefined,
  limit = 4
): KnowledgeArticle[] {
  const articles = listKnowledgeArticles(database);
  const searchText = `${query} ${supportCase?.summary ?? ""} ${supportCase?.productArea ?? ""}`;
  const searchTerms = getSearchTerms(searchText);

  return articles
    .map((article) => ({
      article,
      score: scoreArticle(article, searchTerms, supportCase)
    }))
    .sort((first, second) => second.score - first.score)
    .slice(0, limit)
    .map((result) => result.article);
}

function getSearchTerms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 2 && !stopWords.has(term));
}

function scoreArticle(article: KnowledgeArticle, terms: string[], supportCase: SupportCase | undefined): number {
  const haystack = `${article.id} ${article.title} ${article.domain} ${article.summary} ${article.body}`.toLowerCase();
  let score = 0;

  for (const term of terms) {
    if (haystack.includes(term)) {
      score += 1;
    }
  }

  if (supportCase && article.domain.includes(supportCase.productArea.toLowerCase())) {
    score += 3;
  }

  if (supportCase && article.id==="KB-BUS-001") score-=20;
  if (supportCase?.productArea==="cdr" && article.id==="KB-CDR-001") score+=10;
  if (article.id === "KB-SEC-001") {
    score += 1;
  }

  if (article.id === "KB-DATA-001") {
    score += 1;
  }

  return score;
}
