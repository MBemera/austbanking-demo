import { FileCode2 } from "lucide-react";

type SourcePreviewPanelProps = {
  sourceFile?: {
    path: string;
    sizeBytes: number;
  };
};

export function SourcePreviewPanel({ sourceFile }: SourcePreviewPanelProps) {
  return (
    <section className="panel source-panel">
      <div className="panel-heading">
        <h2>Source File</h2>
        <FileCode2 size={17} />
      </div>

      {sourceFile ? (
        <article className="source-preview">
          <strong>{sourceFile.path}</strong>
          <small>{sourceFile.sizeBytes} bytes</small>
          <p>File content opens in the popup and is cleared when the popup closes.</p>
        </article>
      ) : (
        <p className="muted panel-empty">Open any source path to read it in a temporary popup.</p>
      )}
    </section>
  );
}
