import crypto from "node:crypto";

export type DataClassification = "public" | "internal" | "confidential" | "restricted";

export type Redaction = {
  label: string;
  replacement: string;
};

const redactionRules = [
  {label:"cvv", pattern:/\b(?:cvv2?|cvc2?|security code)\s*(?:is|[:=])?\s*\d{3,4}\b/gi},
  {label:"account_number", pattern:/\b(?:account|acct)\s*(?:number|no\.?|#)?\s*[:=]?\s*\d(?:[ -]?\d){5,11}\b/gi},
  {label:"api_key", pattern:/\b(?:sk-[\w-]{12,}|bearer\s+[\w.-]{12,})/gi},
  {
    label: "email",
    pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi
  },
  {
    label: "api_key",
    pattern: /\b(?:sk|or|pk|ghp|github_pat)_[A-Za-z0-9_=-]{16,}\b/g
  },
  {
    label: "otp_or_pin",
    pattern: /\b(?:otp|one[- ]time passcode|pin)\s*[:=]?\s*\d{4,8}\b/gi
  },
  {
    label: "card_number",
    pattern: /\b\d(?:[ -]?\d){12,18}\b/g
  },
  {
    label: "bsb",
    pattern: /\b\d{3}-\d{3}\b/g
  },
  {
    label: "australian_phone",
    pattern: /\b(?:\+?61|0)[2-478](?:[ -]?\d){8}\b/g
  },
  {
    label: "tfn",
    pattern: /\b(?:tfn|tax file number)\s*[:=]?\s*\d{3}[ -]?\d{3}[ -]?\d{3}\b/gi
  },
  {
    label: "password",
    pattern: /\b(?:password|passphrase|secret)\s*(?:[:=]|\bis\b)\s*\S+/gi
  }
];

export function constantTimeEqual(firstValue: string, secondValue: string): boolean {
  const firstBuffer = Buffer.from(firstValue);
  const secondBuffer = Buffer.from(secondValue);

  if (firstBuffer.length !== secondBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(firstBuffer, secondBuffer);
}

export function redactSensitiveText(text: string): { redactedText: string; redactions: Redaction[] } {
  const redactions: Redaction[] = [];
  let redactedText = text;

  for (const rule of redactionRules) {
    redactedText = redactedText.replace(rule.pattern, () => {
      const replacement = `[REDACTED_${rule.label.toUpperCase()}]`;
      redactions.push({ label: rule.label, replacement });
      return replacement;
    });
  }

  return { redactedText, redactions };
}

export function classifySupportText(text: string): DataClassification {
  const lowerText = text.toLowerCase();

  if (
    /cvv|card number|one[- ]time passcode|otp|password|secret|api key|tax file number|tfn/.test(lowerText) ||
    /\b\d(?:[ -]?\d){12,18}\b/.test(text)
  ) {
    return "restricted";
  }

  if (/account|bsb|payid|customer|transaction|consent|identity|passport|driver|phone|mobile/.test(lowerText)) {
    return "confidential";
  }

  if (/case|incident|task|workflow|internal|audit/.test(lowerText)) {
    return "internal";
  }

  return "public";
}

export function buildContentHash(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
