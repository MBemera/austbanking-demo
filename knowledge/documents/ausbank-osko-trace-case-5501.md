# AusBank NPP Osko Trace Summary

Case: CASE-OSKO-5501
Trace reference: NPP-TRACE-5501
Account: AusBank Everyday Access ****4821
Issued: 4 July 2026 09:24 AEST

## Payment Snapshot

Rail: NPP-Osko
Transaction reference: TXN-EVE-20260704-007
Amount: AUD 620.00
Direction: Debit
Sender status: Cleared at AusBank
Beneficiary visibility: Pending at receiving institution
Payee reference: Masked Osko payee

## Timeline

| Time | Event |
| --- | --- |
| 09:12 | Customer submitted Osko payment from AusBank Internet Banking. |
| 09:12 | AusBank accepted payment instruction and returned sender-side success. |
| 09:14 | NPP trace shows message delivered to beneficiary institution. |
| 09:24 | Customer reported beneficiary had not yet seen funds. |

## Safe Support Action

Confirm the customer used the intended payee alias and amount. Explain that near-real-time payment rails can still require beneficiary-side posting checks. Do not reverse, resend or alter the payment from the copilot. Escalate to payments operations if the beneficiary institution reports no receipt after the local NPP trace window expires.

## Evidence Boundaries

No full account numbers, PayID values, device identifiers, passwords, OTPs or identity documents are present in this record.
