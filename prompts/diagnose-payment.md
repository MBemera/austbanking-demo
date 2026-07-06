# /diagnose

Run a structured payment-support triage:

1. Identify the rail: NPP, PayID, Osko, BPAY, BECS/direct entry, card, or CDR data share.
2. Classify urgency and customer impact.
3. Check safe evidence: timestamps, masked reference IDs, channel, status, consent state, and error codes.
4. Give next support steps that do not move money or change customer accounts.
5. Escalate if fraud, scam, finality, privacy or reportable-incident signals are present.
