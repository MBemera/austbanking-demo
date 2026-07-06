import { FileText, Search } from "lucide-react";
import { FormEvent } from "react";
import type { BankingData } from "../lib/types";

type BankDataPanelProps = {
  bankingData: BankingData;
  query: string;
  onOpenDocument: (documentId: string) => Promise<void>;
  onOpenSourcePath: (sourcePath: string) => Promise<void>;
  onSearch: (query: string) => Promise<void>;
  onUpdateQuery: (query: string) => void;
};

const audFormatter = new Intl.NumberFormat("en-AU", {
  currency: "AUD",
  style: "currency"
});

export function BankDataPanel({
  bankingData,
  query,
  onOpenDocument,
  onOpenSourcePath,
  onSearch,
  onUpdateQuery
}: BankDataPanelProps) {
  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await onSearch(query);
  }

  return (
    <section className="panel bank-panel">
      <div className="panel-heading">
        <h2>AusBank Data</h2>
        <span>{bankingData.transactions.length} txns</span>
      </div>

      <form className="bank-search" onSubmit={handleSubmit}>
        <input
          aria-label="Search AusBank data"
          onChange={(event) => onUpdateQuery(event.target.value)}
          placeholder="Search accounts, transactions, documents"
          value={query}
        />
        <button title="Search AusBank data" type="submit">
          <Search size={16} />
        </button>
      </form>

      <div className="bank-section">
        <h3>Accounts</h3>
        {bankingData.accounts.map((account) => (
          <div className="bank-row" key={account.id}>
            <strong>{account.displayName}</strong>
            <small>
              {account.product} · {account.maskedNumber} · {account.sourcePath}
            </small>
            <button className="source-button compact" onClick={() => onOpenSourcePath(account.sourcePath)} type="button">
              Open source
            </button>
          </div>
        ))}
      </div>

      <div className="bank-section">
        <h3>Transactions</h3>
        {bankingData.transactions.map((transaction) => (
          <div className="bank-row" key={transaction.id}>
            <strong>
              {formatAmount(transaction.amountCents, transaction.direction)} · {transaction.rail}
            </strong>
            <small>
              {transaction.description} · {transaction.status} · {formatDate(transaction.postedAt)} · {transaction.sourcePath}
            </small>
            <button className="source-button compact" onClick={() => onOpenSourcePath(transaction.sourcePath)} type="button">
              Open source
            </button>
          </div>
        ))}
      </div>

      <div className="bank-section">
        <h3>Documents</h3>
        {bankingData.documents.map((document) => (
          <div className="document-row" key={document.id}>
            <FileText size={16} />
            <span>
              <strong>{document.title}</strong>
              <small>
                {document.reference} · {document.sourcePath}
              </small>
              <span className="document-actions">
                <button onClick={() => onOpenDocument(document.id)} type="button">
                  Open DB record
                </button>
                <button onClick={() => onOpenSourcePath(document.sourcePath)} type="button">
                  Open source
                </button>
              </span>
            </span>
          </div>
        ))}
      </div>

    </section>
  );
}

function formatAmount(amountCents: number, direction: "credit" | "debit"): string {
  const amount = audFormatter.format(amountCents / 100);
  return direction === "credit" ? `+${amount}` : `-${amount}`;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString("en-AU", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short"
  });
}
