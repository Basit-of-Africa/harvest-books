import { test } from "node:test";
import assert from "node:assert/strict";
import { ageBucket, buildAgedReport, buildBalanceSheet, buildProfitAndLoss, daysBetween, plTotals, reportToRows, type BalanceRow } from "../src/lib/report-math";

const acc = (code: string, name: string, type: string, balance: number): BalanceRow => ({ id: code, code, name, type, balance });

// A small year: capital 500k, sales 900k (300k still owed), inputs 400k (100k unpaid), wages 150k, depreciation 20k on 200k equipment.
const year: BalanceRow[] = [
  acc("1000", "Cash", "asset", 550000), acc("1100", "Receivables", "asset", 300000), acc("1500", "Equipment", "asset", 200000),
  acc("1510", "Accumulated depreciation", "asset", -20000), acc("2000", "Payables", "liability", 100000), acc("2200", "Loans", "liability", 0),
  acc("3000", "Capital", "equity", 600000), acc("4000", "Sales", "income", 900000), acc("4100", "Other income", "income", 0),
  acc("5000", "Inputs", "expense", 400000), acc("6000", "Wages", "expense", 150000), acc("6400", "Depreciation", "expense", 20000),
];

test("P&L splits cost of sales from operating expenses", () => {
  const t = plTotals(year);
  assert.deepEqual(t, { revenue: 900000, costOfSales: 400000, grossProfit: 500000, expenses: 170000, netProfit: 330000, grossMargin: 55.56 });
  const rep = buildProfitAndLoss(year, { subtitle: "2026", label: "Amount" });
  assert.deepEqual(rep.columns, ["Amount"]);
  assert.ok(!rep.rows.some((r) => r.label === "Other income"), "accounts with no activity are left out");
  assert.deepEqual(rep.rows.at(-1), { label: "Net profit", values: [330000], kind: "total" });
});

test("P&L comparison adds previous and change columns, keeping accounts active only before", () => {
  const prior = year.map((r) => (r.code === "4100" ? { ...r, balance: 5000 } : r.code === "4000" ? { ...r, balance: 600000 } : r));
  const rep = buildProfitAndLoss(year, { subtitle: "", label: "This period", prior, priorLabel: "Last year" });
  assert.deepEqual(rep.columns, ["This period", "Last year", "Change"]);
  assert.deepEqual(rep.rows.find((r) => r.label === "Sales")!.values, [900000, 600000, 300000]);
  assert.deepEqual(rep.rows.find((r) => r.label === "Other income")!.values, [0, 5000, -5000]);
});

test("a net loss is labelled as such", () => {
  const rep = buildProfitAndLoss([acc("4000", "Sales", "income", 100), acc("6300", "General", "expense", 250)], { subtitle: "", label: "Amount" });
  assert.deepEqual(rep.rows.at(-1)!.values, [-150]);
  assert.equal(rep.rows.at(-1)!.label, "Net loss");
});

test("balance sheet balances and splits this year's profit from earlier years", () => {
  // Of the 330k all-time profit, 200k was made this year.
  const ytd = year.map((r) => (r.type === "income" ? { ...r, balance: r.balance ? 500000 : 0 } : r.code === "5000" ? { ...r, balance: 250000 } : r.code === "6000" ? { ...r, balance: 50000 } : r.code === "6400" ? { ...r, balance: 0 } : r));
  const rep = buildBalanceSheet(year, ytd, { subtitle: "At 31 Dec", yearLabel: "2026" });
  const v = (label: string) => rep.rows.find((r) => r.label === label)!.values[0];
  assert.equal(v("Total current assets"), 850000);
  assert.equal(v("Total non-current assets"), 180000);
  assert.equal(v("Total assets"), 1030000);
  assert.equal(v("Total liabilities"), 100000);
  assert.equal(v("Profit for 2026"), 200000);
  assert.equal(v("Retained earnings from earlier years"), 130000);
  assert.equal(v("Total equity"), 930000);
  assert.deepEqual(rep.check, { ok: true, label: "Assets equal liabilities plus equity" });
  assert.ok(!rep.rows.some((r) => r.label === "Non-current liabilities"), "empty sections are hidden");
});

test("balance sheet flags a broken ledger", () => {
  const broken = year.map((r) => (r.code === "1000" ? { ...r, balance: 549000 } : r));
  assert.equal(buildBalanceSheet(broken, broken, { subtitle: "", yearLabel: "" }).check!.ok, false);
});

test("ageing buckets count days past due", () => {
  assert.equal(daysBetween("2026-01-31", "2026-03-01"), 29);
  assert.deepEqual([-5, 0, 1, 30, 31, 60, 61, 90, 91, 400].map(ageBucket), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
});

test("aged report groups by name, ignores settled and future items, and ties to the ledger", () => {
  const items = [
    { name: "Alaba Foods", date: "2026-01-01", dueDate: "2026-01-31", outstanding: 100000 }, // 91 days overdue on 2 May
    { name: "Alaba Foods", date: "2026-04-01", dueDate: "2026-05-01", outstanding: 50000 }, // 1 day
    { name: "Ojo Mills", date: "2026-04-20", dueDate: null, outstanding: 20000 }, // 12 days, no due date
    { name: "Ojo Mills", date: "2026-04-25", dueDate: "2026-06-01", outstanding: 30000 }, // not yet due
    { name: "Paid Up Ltd", date: "2026-02-01", dueDate: "2026-03-01", outstanding: 0 },
    { name: "Future Co", date: "2026-05-10", dueDate: null, outstanding: 9999 },
  ];
  const rep = buildAgedReport(items, { kind: "receivables", asAt: "2026-05-02", subtitle: "", ledger: 200000 });
  assert.deepEqual(rep.columns, ["Not yet due", "1–30 days", "31–60 days", "61–90 days", "Over 90 days", "Total"]);
  assert.deepEqual(rep.rows.map((r) => r.label), ["Alaba Foods", "Ojo Mills", "Total", "Share of total"]);
  assert.deepEqual(rep.rows[0]!.values, [0, 50000, 0, 0, 100000, 150000]);
  assert.deepEqual(rep.rows[1]!.values, [30000, 20000, 0, 0, 0, 50000]);
  assert.deepEqual(rep.rows[2]!.values, [30000, 70000, 0, 0, 100000, 200000]);
  assert.equal(rep.rows[0]!.extra, "2 items, oldest 91 days overdue");
  assert.equal(rep.check!.ok, true);
  assert.equal(rep.notes![0], "85% of the amount owed to you is overdue.");
  assert.equal(buildAgedReport(items, { kind: "payables", asAt: "2026-05-02", subtitle: "", ledger: 190000 }).check!.ok, false);
});

test("CSV rows carry title, headers and two-decimal amounts", () => {
  const rows = reportToRows(buildProfitAndLoss(year, { subtitle: "2026", label: "Amount" }));
  assert.deepEqual(rows.slice(0, 4), [["Profit and loss"], ["2026"], [], ["Line", "Code", "Amount"]]);
  assert.deepEqual(rows.find((r) => r[0] === "  Sales"), ["  Sales", "4000", "900000.00"]);
});

test("previous period shifts whole months by months, other ranges by days", async () => {
  const { previousPeriod } = await import("../src/lib/report-math");
  assert.deepEqual(previousPeriod("2026-01-01", "2026-06-30"), { from: "2025-07-01", to: "2025-12-31" });
  assert.deepEqual(previousPeriod("2026-03-01", "2026-03-31"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(previousPeriod("2026-01-01", "2026-12-31"), { from: "2025-01-01", to: "2025-12-31" });
  assert.deepEqual(previousPeriod("2026-03-10", "2026-03-19"), { from: "2026-02-28", to: "2026-03-09" });
});

test("financial years can start in any month", async () => {
  const { fyStart, fyEnd, fyName } = await import("../src/lib/report-math");
  assert.equal(fyStart("2026-03-15"), "2026-01-01");
  assert.equal(fyStart("2026-03-15", 4), "2025-04-01");
  assert.equal(fyStart("2026-04-01", 4), "2026-04-01");
  assert.equal(fyStart("2026-12-31", 7), "2026-07-01");
  assert.equal(fyStart("2026-06-30", 7), "2025-07-01");
  assert.equal(fyStart("2026-05-05", 13), "2026-01-01", "a bad month falls back to January");
  assert.equal(fyEnd("2025-04-01"), "2026-03-31");
  assert.equal(fyEnd("2027-03-01"), "2028-02-29");
  assert.equal(fyEnd("2026-01-01"), "2026-12-31");
  assert.equal(fyName("2026-01-01"), "2026");
  assert.equal(fyName("2025-04-01"), "2025/26");
  assert.equal(fyName("2099-07-01"), "2099/00");
});
