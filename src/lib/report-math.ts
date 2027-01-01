/**
 * Builds the core financial reports from ledger balances and open items. Pure functions with no database
 * or server imports, so they can be unit-tested and rendered both as a page and as CSV.
 */
import { addDays, r2 } from "./format";

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";
export type BalanceRow = { id: string; code: string; name: string; type: AccountType | string; balance: number };

export type ReportRow = {
  label: string;
  /** One value per value column; null leaves the cell blank. */
  values: (number | null)[];
  kind: "heading" | "line" | "subtotal" | "total";
  code?: string;
  /** Account to drill into from the page. */
  accountId?: string;
  extra?: string;
};
export type Report = {
  title: string;
  subtitle: string;
  columns: string[];
  rows: ReportRow[];
  /** A check shown at the top, such as "Balanced". */
  check?: { ok: boolean; label: string };
  notes?: string[];
};

const sum = (xs: number[]) => r2(xs.reduce((s, x) => s + x, 0));
const isCostOfSales = (r: BalanceRow) => r.type === "expense" && r.code.startsWith("5");

/* ---------- profit and loss ---------- */

export type ProfitAndLoss = {
  revenue: number; costOfSales: number; grossProfit: number; expenses: number; netProfit: number; grossMargin: number | null;
};

export function plTotals(rows: BalanceRow[]): ProfitAndLoss {
  const revenue = sum(rows.filter((r) => r.type === "income").map((r) => r.balance));
  const costOfSales = sum(rows.filter(isCostOfSales).map((r) => r.balance));
  const expenses = sum(rows.filter((r) => r.type === "expense" && !isCostOfSales(r)).map((r) => r.balance));
  const grossProfit = r2(revenue - costOfSales);
  return { revenue, costOfSales, grossProfit, expenses, netProfit: r2(grossProfit - expenses), grossMargin: revenue ? r2((grossProfit / revenue) * 100) : null };
}

/**
 * Profit and loss for a period, with an optional comparison period. Accounts with nothing in either period are left out.
 * Cost of sales is expense accounts coded 5xxx; everything else is an operating expense.
 */
export function buildProfitAndLoss(cur: BalanceRow[], opts: { title?: string; subtitle: string; label: string; prior?: BalanceRow[]; priorLabel?: string }): Report {
  const prior = opts.prior;
  const priorBy = new Map((prior ?? []).map((r) => [r.id, r.balance]));
  const cols = prior ? [opts.label, opts.priorLabel ?? "Previous", "Change"] : [opts.label];
  const vals = (a: number, b?: number) => (prior ? [a, b ?? 0, r2(a - (b ?? 0))] : [a]);
  const section = (heading: string, filter: (r: BalanceRow) => boolean, totalLabel: string, total: number, priorTotal?: number): ReportRow[] => {
    // `cur` holds every account, so an account active only in the comparison period still gets a line.
    const lines = cur.filter(filter).filter((r) => r.balance || priorBy.get(r.id));
    return [
      { label: heading, values: [], kind: "heading" },
      ...lines.map((r): ReportRow => ({ label: r.name, code: r.code, accountId: r.id, values: vals(r.balance, priorBy.get(r.id)), kind: "line" })),
      { label: totalLabel, values: vals(total, priorTotal), kind: "subtotal" },
    ];
  };
  const t = plTotals(cur), p = prior ? plTotals(prior) : undefined;
  const rows: ReportRow[] = [
    ...section("Revenue", (r) => r.type === "income", "Total revenue", t.revenue, p?.revenue),
    ...section("Cost of sales", isCostOfSales, "Total cost of sales", t.costOfSales, p?.costOfSales),
    { label: "Gross profit", values: vals(t.grossProfit, p?.grossProfit), kind: "total", extra: t.grossMargin === null ? undefined : `${t.grossMargin}% margin` },
    ...section("Operating expenses", (r) => r.type === "expense" && !isCostOfSales(r), "Total operating expenses", t.expenses, p?.expenses),
    { label: t.netProfit >= 0 ? "Net profit" : "Net loss", values: vals(t.netProfit, p?.netProfit), kind: "total" },
  ];
  return {
    title: opts.title ?? "Profit and loss", subtitle: opts.subtitle, columns: cols, rows,
    notes: ["Amounts exclude VAT, which is held in the VAT accounts on the balance sheet.", "Depreciation appears once it has been posted from the asset register."],
  };
}

/* ---------- balance sheet ---------- */

/** Current assets are coded below 1500; current liabilities below 2200. */
const currentAsset = (r: BalanceRow) => r.type === "asset" && r.code < "1500";
const currentLiability = (r: BalanceRow) => r.type === "liability" && r.code < "2200";

/**
 * Balance sheet at a date. `asAt` holds cumulative balances up to the date; `yearToDate` holds the
 * financial year's income and expenses so far, which split equity into this year's profit and earlier years'.
 */
export function buildBalanceSheet(asAt: BalanceRow[], yearToDate: BalanceRow[], opts: { subtitle: string; yearLabel: string }): Report {
  const has = (r: BalanceRow) => !!r.balance;
  const lines = (rs: BalanceRow[]) => rs.filter(has).map((r): ReportRow => ({ label: r.name, code: r.code, accountId: r.id, values: [r.balance], kind: "line" }));
  const tot = (rs: BalanceRow[]) => sum(rs.map((r) => r.balance));

  const ca = asAt.filter(currentAsset), nca = asAt.filter((r) => r.type === "asset" && !currentAsset(r));
  const cl = asAt.filter(currentLiability), ncl = asAt.filter((r) => r.type === "liability" && !currentLiability(r));
  const eq = asAt.filter((r) => r.type === "equity");
  const assets = r2(tot(ca) + tot(nca)), liabilities = r2(tot(cl) + tot(ncl));
  const allTimeProfit = plTotals(asAt).netProfit;
  const thisYear = plTotals(yearToDate).netProfit;
  const earlier = r2(allTimeProfit - thisYear);
  const equity = r2(tot(eq) + allTimeProfit);
  const diff = r2(assets - liabilities - equity);

  const rows: ReportRow[] = [
    { label: "Assets", values: [], kind: "heading" },
    { label: "Current assets", values: [], kind: "heading" },
    ...lines(ca),
    { label: "Total current assets", values: [tot(ca)], kind: "subtotal" },
    ...(nca.some(has) ? [
      { label: "Non-current assets", values: [], kind: "heading" } as ReportRow,
      ...lines(nca),
      { label: "Total non-current assets", values: [tot(nca)], kind: "subtotal" } as ReportRow,
    ] : []),
    { label: "Total assets", values: [assets], kind: "total" },
    { label: "Liabilities", values: [], kind: "heading" },
    { label: "Current liabilities", values: [], kind: "heading" },
    ...lines(cl),
    { label: "Total current liabilities", values: [tot(cl)], kind: "subtotal" },
    ...(ncl.some(has) ? [
      { label: "Non-current liabilities", values: [], kind: "heading" } as ReportRow,
      ...lines(ncl),
      { label: "Total non-current liabilities", values: [tot(ncl)], kind: "subtotal" } as ReportRow,
    ] : []),
    { label: "Total liabilities", values: [liabilities], kind: "total" },
    { label: "Net assets", values: [r2(assets - liabilities)], kind: "total" },
    { label: "Equity", values: [], kind: "heading" },
    ...lines(eq),
    ...(earlier ? [{ label: "Retained earnings from earlier years", values: [earlier], kind: "line" } as ReportRow] : []),
    { label: `Profit for ${opts.yearLabel}`, values: [thisYear], kind: "line" },
    { label: "Total equity", values: [equity], kind: "total" },
  ];
  return {
    title: "Balance sheet", subtitle: opts.subtitle, columns: ["Amount"], rows,
    check: diff === 0 ? { ok: true, label: "Assets equal liabilities plus equity" } : { ok: false, label: `Out of balance by ${diff}` },
    notes: ["Accumulated depreciation shows as a negative asset, reducing equipment to its book value."],
  };
}

/* ---------- comparison periods ---------- */

const monthEnd = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/**
 * The period just before [from, to]. Whole calendar months shift by whole months (January to June
 * compares with July to December); any other range shifts by its length in days.
 */
export function previousPeriod(from: string, to: string) {
  const [fy, fm, fd] = from.split("-").map(Number), [ty, tm] = to.split("-").map(Number);
  if (fd === 1 && to === monthEnd(ty!, tm!)) {
    const months = (ty! * 12 + tm!) - (fy! * 12 + fm!) + 1;
    const start = new Date(Date.UTC(fy!, fm! - 1 - months, 1)).toISOString().slice(0, 10);
    return { from: start, to: addDays(from, -1) };
  }
  const len = daysBetween(from, to);
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -len), to: prevTo };
}

/* ---------- aged receivables and payables ---------- */

export const AGE_BUCKETS = ["Not yet due", "1–30 days", "31–60 days", "61–90 days", "Over 90 days"] as const;

export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((Date.parse(toISO + "T00:00:00Z") - Date.parse(fromISO + "T00:00:00Z")) / 864e5);
}

/** Which column an amount falls in, by days past its due date. */
export function ageBucket(daysOverdue: number): number {
  if (daysOverdue <= 0) return 0;
  if (daysOverdue <= 30) return 1;
  if (daysOverdue <= 60) return 2;
  if (daysOverdue <= 90) return 3;
  return 4;
}

export type OpenItem = { name: string; date: string; dueDate: string | null; outstanding: number };

/**
 * Groups open debtor or creditor balances by person and by age. An item with no due date is treated as due on its date.
 * `ledger` is the receivables or payables account balance at the same date, to show the report ties to the books.
 */
export function buildAgedReport(items: OpenItem[], opts: { kind: "receivables" | "payables"; asAt: string; subtitle: string; ledger: number }): Report {
  const byName = new Map<string, { buckets: number[]; oldest: number; count: number }>();
  for (const it of items) {
    if (!(r2(it.outstanding) > 0) || it.date > opts.asAt) continue;
    const overdue = daysBetween(it.dueDate ?? it.date, opts.asAt);
    const g = byName.get(it.name) ?? { buckets: [0, 0, 0, 0, 0], oldest: 0, count: 0 };
    g.buckets[ageBucket(overdue)] = r2(g.buckets[ageBucket(overdue)]! + it.outstanding);
    g.oldest = Math.max(g.oldest, overdue);
    g.count++;
    byName.set(it.name, g);
  }
  const people = [...byName.entries()].map(([name, g]) => ({ name, ...g, total: sum(g.buckets) }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const totals = AGE_BUCKETS.map((_, i) => sum(people.map((p) => p.buckets[i]!)));
  const total = sum(totals);
  const overdue = r2(total - totals[0]!);
  const diff = r2(opts.ledger - total);
  const who = opts.kind === "receivables" ? "customers" : "suppliers";
  return {
    title: opts.kind === "receivables" ? "Aged receivables" : "Aged payables",
    subtitle: opts.subtitle,
    columns: [...AGE_BUCKETS, "Total"],
    rows: [
      ...people.map((p): ReportRow => ({
        label: p.name, values: [...p.buckets, p.total], kind: "line",
        extra: `${p.count} item${p.count === 1 ? "" : "s"}${p.oldest > 0 ? `, oldest ${p.oldest} days overdue` : ""}`,
      })),
      { label: "Total", values: [...totals, total], kind: "total" },
      { label: "Share of total", values: totals.map((t) => (total ? r2((t / total) * 100) : 0)).concat([total ? 100 : 0]), kind: "subtotal", extra: "%" },
    ],
    check: diff === 0
      ? { ok: true, label: `Matches the ${opts.kind === "receivables" ? "accounts receivable" : "accounts payable"} ledger` }
      : { ok: false, label: `Ledger shows ${opts.ledger}, ${diff > 0 ? "more" : "less"} than open items by ${Math.abs(diff)}` },
    notes: [
      total ? `${r2((overdue / total) * 100)}% of the amount ${opts.kind === "receivables" ? "owed to you" : "you owe"} is overdue.` : `No open balances with ${who}.`,
      "Ages count from the due date, or from the entry date when no due date was set. Payments dated after the report date are not counted.",
    ],
  };
}

/* ---------- CSV ---------- */

/** Rows for a CSV download of any report. The caller escapes cells. */
export function reportToRows(rep: Report, percentRowLabel = "Share of total"): (string | number)[][] {
  const out: (string | number)[][] = [[rep.title], [rep.subtitle], [], ["Line", "Code", ...rep.columns]];
  for (const r of rep.rows) {
    const label = r.kind === "line" ? "  " + r.label : r.label;
    out.push([label, r.code ?? "", ...r.values.map((v) => (v === null || v === undefined ? "" : r.label === percentRowLabel ? `${v}%` : v.toFixed(2)))]);
  }
  if (rep.check) out.push([], [rep.check.label]);
  return out;
}

/* ---------- financial year ---------- */

const pad2 = (n: number) => String(n).padStart(2, "0");
const okMonth = (m: number) => (Number.isInteger(m) && m >= 1 && m <= 12 ? m : 1);

/** First day of the financial year that contains `date`, for a year starting in `startMonth` (1 = January). */
export function fyStart(date: string, startMonth = 1): string {
  const sm = okMonth(startMonth);
  const y = +date.slice(0, 4), m = +date.slice(5, 7);
  return `${m >= sm ? y : y - 1}-${pad2(sm)}-01`;
}

/** Last day of the financial year that starts on `start`. */
export function fyEnd(start: string): string {
  const y = +start.slice(0, 4), m = +start.slice(5, 7);
  return new Date(Date.UTC(y + 1, m - 1, 0)).toISOString().slice(0, 10);
}

/** "2026" for a calendar year, "2025/26" for one that straddles two calendar years. */
export function fyName(start: string): string {
  const y = +start.slice(0, 4);
  return start.slice(5, 7) === "01" ? String(y) : `${y}/${String(y + 1).slice(2)}`;
}
