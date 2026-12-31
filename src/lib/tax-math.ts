/**
 * Withholding tax and VAT rules for Nigeria.
 * WHT: Deduction of Tax at Source (Withholding) Regulations 2024, kept in force from 1 January 2026 by the Nigeria Tax
 * Administration Act 2025 (s.146). Rates double when the supplier has no TIN. A small business (turnover ₦25 million or less)
 * need not deduct. VAT: 7.5% (Nigeria Tax Act 2025); the monthly return and payment are due by the 21st of the next month (NTAA s.22).
 */

/** What the business deducted when paying a supplier. The rate is the leading number, so the stored text explains itself. */
export const WHT_DEDUCTED_OPTIONS = [
  "None",
  "2%: goods, services or construction",
  "5%: professional, consultancy or management fees",
  "10%: rent, interest or royalties",
  "4%: goods or services, supplier has no TIN",
  "10%: professional fees, supplier has no TIN",
  "20%: rent or interest, supplier has no TIN",
] as const;

/** What a customer deducted when paying the business. Their credit note counts against the business's own income tax. */
export const WHT_SUFFERED_OPTIONS = ["None", "2% deducted by customer", "5% deducted by customer", "10% deducted by customer"] as const;

export const whtRate = (option: string | null | undefined): number => {
  const n = parseFloat(String(option ?? ""));
  return Number.isFinite(n) && n > 0 && n <= 30 ? n : 0;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** WHT is worked out on the amount before VAT. */
export const whtAmount = (netOfVat: number, option: string | null | undefined) => r2(Math.max(0, netOfVat) * whtRate(option) / 100);

export const isMonth = (p: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);

export function monthBounds(period: string): { from: string; to: string } {
  const [y, m] = period.split("-").map(Number);
  return { from: `${period}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

export function prevMonth(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

export function nextMonth(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

/** VAT and WHT (paid to the NRS) are both due by the 21st of the month after. */
export const dueDate21 = (period: string) => `${nextMonth(period)}-21`;

/**
 * One month's VAT position. Input VAT above output VAT is carried forward as a credit to later months (NTA s.155);
 * a refund can be asked for instead, but carrying forward is the usual course and what we model.
 */
export function vatPosition(output: number, input: number, creditBroughtForward: number) {
  const o = r2(output), i = r2(input), bf = r2(Math.max(0, creditBroughtForward));
  const diff = r2(o - i - bf);
  return { output: o, input: i, creditBroughtForward: bf, payable: diff > 0 ? diff : 0, creditCarriedForward: diff < 0 ? r2(-diff) : 0 };
}
