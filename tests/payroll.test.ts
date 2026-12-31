import { test } from "node:test";
import assert from "node:assert/strict";
import { annualTax, computeLine, DEFAULT_PAYROLL_SETTINGS as S, payeDueDate, pensionDueDate, periodLabel, rentRelief, runTotals, type LineInput } from "../src/lib/payroll-math";

const base: LineInput = { basic: 0, housing: 0, transport: 0, otherAllowances: 0, oneOff: 0, otherDeductions: 0, annualRent: 0, annualReliefs: 0, pension: false, nhf: false };

test("tax bands (Nigeria Tax Act 2025)", () => {
  assert.equal(annualTax(800_000), 0);
  assert.equal(annualTax(1_200_000), 60_000);
  assert.equal(annualTax(3_000_000), 330_000);
  assert.equal(annualTax(12_000_000), 330_000 + 1_620_000);
  assert.equal(annualTax(60_000_000), 330_000 + 1_620_000 + 2_730_000 + 5_750_000 + 2_500_000);
  assert.equal(annualTax(-5), 0);
});

test("rent relief is 20% of rent, capped at 500,000", () => {
  assert.equal(rentRelief(600_000), 120_000);
  assert.equal(rentRelief(5_000_000), 500_000);
});

test("₦100,000 a month matches the published worked example", () => {
  assert.equal(computeLine({ ...base, basic: 100_000 }, S).paye, 5_000);
  assert.equal(computeLine({ ...base, basic: 100_000, annualRent: 600_000 }, S).paye, 3_500);
});

test("pension and NHF are deducted before tax and from pay", () => {
  const r = computeLine({ ...base, basic: 300_000, housing: 150_000, transport: 50_000, otherAllowances: 20_000, pension: true, nhf: true }, S);
  assert.equal(r.gross, 520_000);
  assert.equal(r.pensionEmployee, 40_000);   // 8% of 500,000 (not the other allowance)
  assert.equal(r.pensionEmployer, 50_000);   // 10%
  assert.equal(r.nhf, 7_500);                // 2.5% of basic
  assert.equal(r.chargeable, (520_000 - 47_500) * 12);
  assert.equal(r.paye, Math.round(annualTax(5_670_000) / 12 * 100) / 100);
  assert.equal(r.net, Math.round((520_000 - 40_000 - 7_500 - r.paye) * 100) / 100);
  assert.equal(r.nsitf, 5_200);
  assert.equal(r.employerCost, 520_000 + 50_000 + 5_200);
});

test("minimum wage earners pay no PAYE", () => {
  const r = computeLine({ ...base, basic: 70_000 }, S);
  assert.equal(r.exempt, true); assert.equal(r.paye, 0); assert.equal(r.net, 70_000);
  assert.equal(computeLine({ ...base, basic: 70_001 }, S).exempt, false);
});

test("one-off pay is taxed at the margin, not annualised", () => {
  const plain = computeLine({ ...base, basic: 250_000 }, S);
  const bonus = computeLine({ ...base, basic: 250_000, oneOff: 500_000 }, S);
  assert.equal(bonus.gross, 750_000);
  assert.equal(bonus.payeOneOff, annualTax(3_500_000) - annualTax(3_000_000)); // 500k at 18%
  assert.equal(bonus.paye, plain.paye + 90_000);
});

test("other deductions never push net pay below zero", () => {
  const r = computeLine({ ...base, basic: 100_000, otherDeductions: 1_000_000 }, S);
  assert.equal(r.net, 0);
  assert.equal(r.otherDeductions, 95_000);
});

test("settings switch employer costs off", () => {
  const r = computeLine({ ...base, basic: 200_000, pension: true }, { ...S, nsitf: false, pensionEmployer: 12 });
  assert.equal(r.nsitf, 0); assert.equal(r.pensionEmployer, 24_000);
});

test("totals, labels and due dates", () => {
  const t = runTotals([{ gross: 100, net: 80, paye: "5.5" }, { gross: 50.25, net: 40 }]);
  assert.equal(t.gross, 150.25); assert.equal(t.paye, 5.5); assert.equal(t.net, 120);
  assert.equal(periodLabel("2026-12"), "December 2026");
  assert.equal(payeDueDate("2026-12-28"), "2027-01-10");
  assert.equal(pensionDueDate("2026-12-25"), "2027-01-05"); // Fri 25 Dec + 7 working days
});

test("annual PAYE rows add up each employee's year", async () => {
  const { yearRows, itfEstimate } = await import("../src/lib/payroll-math");
  const line = (employeeId: string, period: string, taxState: string, gross: number, paye: number) => ({ employeeId, name: employeeId === "a" ? "Amina" : "Chidi", staffId: "", taxState, period, gross, pensionEmployee: gross * 0.08, nhf: 0, rentRelief: 240_000, paye, employerCost: gross * 1.11 });
  const rows = yearRows([line("a", "2026-02", "Lagos", 520_000, 63_950), line("a", "2026-01", "Lagos", 520_000, 63_950), line("b", "2026-03", "Ogun", 150_000, 10_250)]);
  assert.equal(rows.length, 2);
  const a = rows.find((r) => r.employeeId === "a")!;
  assert.equal(a.months, 2); assert.equal(a.first, "2026-01"); assert.equal(a.last, "2026-02");
  assert.equal(a.gross, 1_040_000); assert.equal(a.paye, 127_900); assert.equal(a.rentRelief, 40_000, "two twelfths of the annual relief");
  assert.equal(a.taxable, 1_040_000 - 83_200 - 40_000);
  assert.equal(rows[0].taxState, "Lagos", "grouped by state");
  assert.deepEqual(itfEstimate(10_000_000, 3, 10_000_000), { liable: false, amount: 0, reason: "fewer than 5 staff and turnover under ₦50 million" });
  assert.equal(itfEstimate(10_000_000, 5, 0).amount, 100_000);
  assert.equal(itfEstimate(10_000_000, 2, 60_000_000).liable, true);
});
