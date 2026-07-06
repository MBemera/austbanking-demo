---
articleId: KB-DATA-001
domain: data-protection
sourceFiles:
  - synthetic:cleanroom data handling
---

# Data Classification

Classify support input before model use.

- Public: product information, generic support questions and public status messages.
- Internal: synthetic case IDs, non-sensitive workflow notes and operational playbooks.
- Confidential: masked account references, partial identifiers, support case metadata and customer impact notes.
- Restricted: card PAN, CVV, PIN, OTP, passwords, API keys, full identity documents, raw CDR exports, full account numbers, TFNs and sensitive personal information.

Restricted data must be redacted before model calls. The UI should show what was removed without storing the original sensitive values in audit logs.
