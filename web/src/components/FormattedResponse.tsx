import { formatAgentResponse } from "../lib/responseFormat";

type FormattedResponseProps = {
  content: string;
  isStreaming: boolean;
};

export function FormattedResponse({ content, isStreaming }: FormattedResponseProps) {
  const blocks = formatAgentResponse(content);

  if (blocks.length === 0 && isStreaming) {
    return (
      <div className="streaming-note" aria-live="polite">
        Drafting a clear answer...
      </div>
    );
  }

  return (
    <div className="formatted-response">
      {blocks.map((block) => {
        if (block.type === "heading") {
          return <h3 key={block.id}>{block.text}</h3>;
        }

        if (block.type === "list") {
          return (
            <ol key={block.id}>
              {block.items.map((item, index) => (
                <li key={`${block.id}-${index}`}>{item}</li>
              ))}
            </ol>
          );
        }

        return <p key={block.id}>{block.text}</p>;
      })}

      {isStreaming && blocks.length > 0 && <span className="streaming-cursor" aria-hidden="true" />}
    </div>
  );
}
