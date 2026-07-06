---
articleId: KB-PAY-001
domain: payments
sourceFiles:
  - public:RBA New Payments Platform overview
  - public:CDR banking API standards
---

# Australian Payment Rails

Australian support work often needs to distinguish the rail before diagnosing an issue.

- NPP is fast account-to-account infrastructure for near real-time 24/7 payments and richer remittance information.
- PayID is an addressing layer that can use aliases such as phone numbers, email addresses or ABNs instead of BSB/account details.
- Osko is an overlay service on NPP.
- BPAY is biller-reference based and should be diagnosed with biller code, masked customer reference and lodgement channel.
- BECS/direct entry is batch-oriented and time-window dependent.
- Card disputes should be treated separately from account-to-account payments and must not ask for CVV or full PAN.
- CDR/Open Banking data sharing is consent-driven and read-only in this copilot.

Support guidance: confirm the rail, collect masked references only, avoid payment initiation, and escalate fraud/scam/finality concerns.
