import { BookOpen } from "lucide-react";
import type { KnowledgeArticle, KnowledgeArticleSummary } from "../lib/types";

type EvidencePanelProps = {
  allArticles: KnowledgeArticleSummary[];
  evidence: KnowledgeArticle[];
  onOpenSourcePath: (sourcePath: string) => Promise<void>;
};

export function EvidencePanel({ allArticles, evidence, onOpenSourcePath }: EvidencePanelProps) {
  const isShowingAnswerEvidence = evidence.length > 0;
  const articles = isShowingAnswerEvidence ? evidence : allArticles.slice(0, 4);

  return (
    <section className="panel evidence-panel">
      <div className="panel-heading">
        <h2>Evidence</h2>
        <span>{isShowingAnswerEvidence ? "used in last answer" : "knowledge base"}</span>
      </div>

      <div className="article-list">
        {articles.map((article) => (
          <button
            className="article-row"
            key={article.id}
            onClick={() => onOpenSourcePath(article.sourcePath)}
            title={`Read ${article.id}`}
            type="button"
          >
            <strong>
              <BookOpen size={13} /> {article.id}
            </strong>
            <h3>{article.title}</h3>
            <p>{article.summary}</p>
            <small>
              {article.domain} · {article.sensitivity} · click to read
            </small>
          </button>
        ))}
      </div>
    </section>
  );
}
