// Synthetic business facts the copilot may discuss when no case is selected.
// These are fictional cleanroom figures, safe to share, and are passed to the
// model as data (never as instructions).
export const businessProfile = {
  name: "AusBank Limited (synthetic)",
  headquarters: "Sydney, Australia",
  founded: 1994,
  retailCustomers: "2.4 million",
  businessCustomers: "180,000",
  employees: "8,900",
  totalAssetsAud: "148.6 billion",
  totalDepositsAud: "96.2 billion",
  grossLoansAud: "112.4 billion",
  operatingIncomeAud: "6.4 billion",
  netProfitAfterTaxAud: "1.87 billion",
  netInterestMargin: "1.92 percent",
  returnOnEquity: "11.3 percent",
  costToIncomeRatio: "46.5 percent",
  cet1CapitalRatio: "11.8 percent"
} as const;

export function formatBusinessProfile(): string {
  return [
    `Name: ${businessProfile.name}`,
    `Headquarters: ${businessProfile.headquarters}`,
    `Founded: ${businessProfile.founded}`,
    `Retail customers: ${businessProfile.retailCustomers}`,
    `Business customers: ${businessProfile.businessCustomers}`,
    `Employees: ${businessProfile.employees}`,
    `Total assets: AUD ${businessProfile.totalAssetsAud}`,
    `Total deposits: AUD ${businessProfile.totalDepositsAud}`,
    `Gross loans: AUD ${businessProfile.grossLoansAud}`,
    `Operating income (FY2025): AUD ${businessProfile.operatingIncomeAud}`,
    `Net profit after tax (FY2025): AUD ${businessProfile.netProfitAfterTaxAud}`,
    `Net interest margin: ${businessProfile.netInterestMargin}`,
    `Return on equity: ${businessProfile.returnOnEquity}`,
    `Cost-to-income ratio: ${businessProfile.costToIncomeRatio}`,
    `CET1 capital ratio: ${businessProfile.cet1CapitalRatio}`
  ]
    .map((line) => `- ${line}`)
    .join("\n");
}
