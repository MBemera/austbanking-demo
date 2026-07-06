import { Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";

export type InfoDialogEdit = {
  initialBody: string;
  policyNote: string;
  onSave: (body: string, reason: string) => Promise<void>;
};

export type InfoDialogAction = {
  label: string;
  onClick: () => void;
};

export type InfoDialogContent = {
  body?: string;
  bodyLabel?: string;
  title: string;
  description: string;
  details?: string[];
  edit?: InfoDialogEdit;
  actions?: InfoDialogAction[];
};

type InfoDialogProps = {
  content?: InfoDialogContent;
  onClose: () => void;
};

export function InfoDialog({ content, onClose }: InfoDialogProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftBody, setDraftBody] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editError, setEditError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setIsEditing(false);
    setDraftBody(content?.edit?.initialBody ?? "");
    setEditReason("");
    setEditError("");
    setIsSaving(false);
  }, [content]);

  useEffect(() => {
    if (!content) {
      return;
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [content, onClose]);

  if (!content) {
    return null;
  }

  async function handleSave() {
    if (!content?.edit || isSaving) {
      return;
    }

    if (!draftBody.trim()) {
      setEditError("The record body cannot be empty.");
      return;
    }

    if (editReason.trim().length < 3) {
      setEditError("A short edit reason is required for the audit trail.");
      return;
    }

    setIsSaving(true);
    setEditError("");

    try {
      await content.edit.onSave(draftBody.trim(), editReason.trim());
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Could not save the edit.");
      setIsSaving(false);
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <section
        aria-labelledby="info-dialog-title"
        aria-modal="true"
        className="info-dialog"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="dialog-heading">
          <h2 id="info-dialog-title">{content.title}</h2>
          <button aria-label="Close information pop-up" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>

        <p>{content.description}</p>

        {content.details && content.details.length > 0 && (
          <ol>
            {content.details.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ol>
        )}

        {content.body && !isEditing && (
          <div className="dialog-body">
            {content.bodyLabel && <strong>{content.bodyLabel}</strong>}
            <pre>{content.body}</pre>
          </div>
        )}

        {content.edit && isEditing && (
          <div className="dialog-edit">
            <strong>Edit record body</strong>
            <textarea
              aria-label="Record body"
              onChange={(event) => setDraftBody(event.target.value)}
              rows={10}
              value={draftBody}
            />
            <input
              aria-label="Edit reason"
              onChange={(event) => setEditReason(event.target.value)}
              placeholder="Edit reason (required, kept in the audit trail)"
              value={editReason}
            />
            <p className="dialog-policy-note">{content.edit.policyNote}</p>
            {editError && <p className="dialog-error">{editError}</p>}
          </div>
        )}

        <div className="dialog-actions">
          {content.edit && !isEditing && (
            <button onClick={() => setIsEditing(true)} type="button">
              <Pencil size={15} />
              Edit record
            </button>
          )}
          {content.edit && isEditing && (
            <>
              <button disabled={isSaving} onClick={handleSave} type="button">
                {isSaving ? "Saving..." : "Save edit"}
              </button>
              <button className="secondary" disabled={isSaving} onClick={() => setIsEditing(false)} type="button">
                Cancel
              </button>
            </>
          )}
          {content.actions?.map((action) => (
            <button key={action.label} onClick={action.onClick} type="button">
              {action.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
