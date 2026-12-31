/**
 * Nigerian payroll arithmetic, as pure functions.
 *
 * PAYE follows the Nigeria Tax Act 2025 (in force from 1 January 2026):
 *  - six bands: first ₦800,000 at 0%, next ₦2.2m at 15%, next ₦9m at 18%, next ₦13m at 21%, next ₦25m at 23%, above ₦50m at 25%;
 *  - the consolidated relief allowance is gone; rent relief is 20% of annual rent paid, capped at ₦500,000;
 *  - pension, NHF, NHIS, life assurance and owner-occupied mortgage interest are deductible;
 *  - employees on the national minimum wage or less pay no PAYE.
 * Pension follows the Pension Reform Act 2014: at least 8% employee and 10% employer, on basic + housing + transport.
 * NHF is 2.5% of basic salary. NSITF (Employee's Compensation Act 2010) is 1% of payroll, paid by the employer.
 * PAYE is worked out by annualising regular monthly pay; one-off pay is taxed at the margin on top of it.
 */
import { r2 } from "./format";

export const PAYE_BANDS: [upTo: number, rate: number][] = [
  [800_000, 0], [3_000_000, 0.15], [12_000_000, 0.18], [25_000_000, 0.21], [50_000_000, 0.23], [Infinity, 0.25],
];
export const RENT_RELIEF_RATE = 0.2;
export const RENT_RELIEF_CAP = 500_000;

export type PayrollSettings = {
  pensionEmployee: number;   // % of basic + housing + transport
  pensionEmployer: number;   // %
  nhfRate: number;           // % of basic
  nsitf: boolean;            // employer pays NSITF
  nsitfRate: number;         // % of gross monthly pay
  minimumWage: number;       // monthly national minimum wage, ₦
};
export const DEFAULT_PAYROLL_SETTINGS: PayrollSettings = { pensionEmployee: 8, pensionEmployer: 10, nhfRate: 2.5, nsitf: true, nsitfRate: 1, minimumWage: 70_000 };

/** Annual tax on chargeable income, band by band. */
export function annualTax(chargeable: number): number {
  let tax = 0, floor = 0;
  for (const [upTo, rate] of PAYE_BANDS) {
    if (chargeable <= floor) break;
    tax += (Math.min(chargeable, upTo) - floor) * rate;
    floor = upTo;
  }
  return r2(tax);
}

export const rentRelief = (annualRent: number) => r2(Math.min(Math.max(0, annualRent) * RENT_RELIEF_RATE, RENT_RELIEF_CAP));

export type LineInput = {
  basic: number; housing: number; transport: number; otherAllowances: number;   // monthly, regular
  oneOff: number;            // this month only: bonus, overtime, arrears
  otherDeductions: number;   // after tax: loan or advance repayments, union dues
  annualRent: number;        // rent the employee pays a year, for rent relief
  annualReliefs: number;     // NHIS, life assurance, mortgage interest, a year
  pension: boolean; nhf: boolean;
};

export type LineResult = {
  gross: number;             // regular monthly pay + one-off pay
  pensionable: number;
  pensionEmployee: number; pensionEmployer: number; nhf: number;
  rentRelief: number;        // annual
  chargeable: number;        // annual, regular pay only
  paye: number; payeOneOff: number; exempt: boolean;
  otherDeductions: number;
  net: number;
  nsitf: number;
  employerCost: number;      // gross + employer pension + NSITF
};

export function computeLine(i: LineInput, s: PayrollSettings): LineResult {
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const basic = n(i.basic), housing = n(i.housing), transport = n(i.transport), other = n(i.otherAllowances), oneOff = n(i.oneOff);
  const regular = basic + housing + transport + other;
  const gross = r2(regular + oneOff);
  const pensionable = r2(basic + housing + transport);
  const pensionEmployee = i.pension ? r2(pensionable * s.pensionEmployee / 100) : 0;
  const pensionEmployer = i.pension ? r2(pensionable * s.pensionEmployer / 100) : 0;
  const nhf = i.nhf ? r2(basic * s.nhfRate / 100) : 0;
  const relief = rentRelief(n(i.annualRent));
  const chargeable = r2(Math.max(0, regular * 12 - (pensionEmployee + nhf) * 12 - n(i.annualReliefs) - relief));
  const exempt = regular * 12 + oneOff <= s.minimumWage * 12;
  const yearTax = annualTax(chargeable);
  const paye = exempt ? 0 : r2(yearTax / 12);
  const payeOneOff = exempt || !oneOff ? 0 : r2(annualTax(chargeable + oneOff) - yearTax);
  const totalPaye = r2(paye + payeOneOff);
  const otherDeductions = r2(Math.min(n(i.otherDeductions), Math.max(0, gross - pensionEmployee - nhf - totalPaye)));
  const net = r2(gross - pensionEmployee - nhf - totalPaye - otherDeductions);
  const nsitf = s.nsitf ? r2(gross * s.nsitfRate / 100) : 0;
  return { gross, pensionable, pensionEmployee, pensionEmployer, nhf, rentRelief: relief, chargeable, paye: totalPaye, payeOneOff, exempt, otherDeductions, net, nsitf, employerCost: r2(gross + pensionEmployer + nsitf) };
}

export type RunTotals = { gross: number; paye: number; pensionEmployee: number; pensionEmployer: number; nhf: number; nsitf: number; otherDeductions: number; net: number; employerCost: number };
export function runTotals(lines: Partial<Record<keyof RunTotals, number | string>>[]): RunTotals {
  const keys: (keyof RunTotals)[] = ["gross", "paye", "pensionEmployee", "pensionEmployer", "nhf", "nsitf", "otherDeductions", "net", "employerCost"];
  const t = Object.fromEntries(keys.map((k) => [k, 0])) as RunTotals;
  for (const l of lines) for (const k of keys) t[k] = r2(t[k] + Number(l[k] ?? 0));
  return t;
}

/** "2026-12" → "December 2026" */
export function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}
export const isPeriod = (p: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
export function lastDayOf(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
/** PAYE is due by the 10th of the month after the salaries are paid. */
export function payeDueDate(payDate: string): string {
  const d = new Date(payDate + "T00:00:00Z");
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 10)).toISOString().slice(0, 10);
}
/** Pension is due within seven working days of paying salaries (Pension Reform Act 2014, s.11). */
export function pensionDueDate(payDate: string): string {
  const d = new Date(payDate + "T00:00:00Z");
  let left = 7;
  while (left > 0) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) left--; }
  return d.toISOString().slice(0, 10);
}

/* ---------- annual returns ---------- */

export type YearLine = { employeeId: string; name: string; staffId: string; taxState: string; period: string; gross: number; pensionEmployee: number; nhf: number; rentRelief: number; paye: number; employerCost: number };
export type YearRow = { employeeId: string; name: string; staffId: string; taxState: string; months: number; first: string; last: string; gross: number; pension: number; nhf: number; rentRelief: number; taxable: number; paye: number };

/**
 * One row per employee for the employer's annual PAYE return (Form H1, due 31 January for the year before).
 * Rent relief is stored as an annual figure on each month's line, so each month contributes a twelfth.
 * The state is the one on the latest payslip.
 */
export function yearRows(lines: YearLine[]): YearRow[] {
  const map = new Map<string, YearRow>();
  for (const l of [...lines].sort((a, b) => a.period.localeCompare(b.period))) {
    const r = map.get(l.employeeId) ?? { employeeId: l.employeeId, name: l.name, staffId: l.staffId, taxState: l.taxState, months: 0, first: l.period, last: l.period, gross: 0, pension: 0, nhf: 0, rentRelief: 0, taxable: 0, paye: 0 };
    r.months += 1; r.last = l.period; r.name = l.name; r.staffId = l.staffId; r.taxState = l.taxState || r.taxState;
    r.gross += l.gross; r.pension += l.pensionEmployee; r.nhf += l.nhf; r.rentRelief += l.rentRelief / 12; r.paye += l.paye;
    map.set(l.employeeId, r);
  }
  const rr = (n: number) => Math.round(n * 100) / 100;
  return [...map.values()].map((r) => {
    const gross = rr(r.gross), pension = rr(r.pension), nhf = rr(r.nhf), rentRelief = rr(r.rentRelief);
    return { ...r, gross, pension, nhf, rentRelief, taxable: rr(Math.max(0, gross - pension - nhf - rentRelief)), paye: rr(r.paye) };
  }).sort((a, b) => (a.taxState || "~").localeCompare(b.taxState || "~") || a.name.localeCompare(b.name));
}

/**
 * Industrial Training Fund: employers with 5 or more staff, or turnover of ₦50 million or more, pay 1% of the year's
 * total payroll (ITF (Amendment) Act 2011, s.6). The return and payment are due by 1 April of the following year.
 */
export const ITF_RATE = 1;
export function itfEstimate(totalPayroll: number, maxStaff: number, turnover: number) {
  const liable = maxStaff >= 5 || turnover >= 50_000_000;
  return { liable, amount: liable ? Math.round(totalPayroll * ITF_RATE) / 100 : 0, reason: maxStaff >= 5 ? `${maxStaff} staff at the busiest month (5 or more)` : turnover >= 50_000_000 ? "turnover of ₦50 million or more" : `fewer than 5 staff and turnover under ₦50 million` };
}
