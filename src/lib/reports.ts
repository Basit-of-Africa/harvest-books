import "server-only";
import { and, eq, lte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { ACC } from "./accounts";
import { accountBalances } from "./summary";
import { fmtDate, r2, toNum } from "./format";
import { buildAgedReport, buildBalanceSheet, buildProfitAndLoss, previousPeriod, type Report, fyName, fyStart } from "./report-math";

export const REPORTS = {
  "profit-and-loss": { title: "Profit and loss", blurb: "Revenue, cost of sales and expenses for a period, with gross and net profit. Compare with the previous period or last year." },
  "balance-sheet": { title: "Balance sheet", blurb: "What the business owns and owes at a date, and the owner's equity, including profit for the year." },
  "aged-receivables": { title: "Aged receivables", blurb: "Who owes you money and how overdue it is, in 30-day columns. Ties to the accounts receivable ledger." },
  "aged-payables": { title: "Aged payables", blurb: "Who you owe and when it falls due, in 30-day columns. Ties to the accounts payable ledger." },
} as const;
export type ReportId = keyof typeof REPORTS;
export const isReportId = (s: string): s is ReportId => s in REPORTS;

export type Compare = "none" | "previous" | "year";
export type ReportParams = { from: string; to: string; compare: Compare };

const yearBack = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  // 29 February goes to 28 February.
  const last = new Date(Date.UTC(y! - 1, m!, 0)).getUTCDate();
  return `${y! - 1}-${String(m).padStart(2, "0")}-${String(Math.min(d!, last)).padStart(2, "0")}`;
};

export async function profitAndLoss(businessId: string, p: ReportParams): Promise<Report> {
  const cur = await accountBalances(businessId, p.from, p.to);
  const span = `${fmtDate(p.from)} to ${fmtDate(p.to)}`;
  if (p.compare === "none") return buildProfitAndLoss(cur, { subtitle: span, label: "Amount" });
  const prev = p.compare === "year" ? { from: yearBack(p.from), to: yearBack(p.to) } : previousPeriod(p.from, p.to);
  const prior = await accountBalances(businessId, prev.from, prev.to);
  return buildProfitAndLoss(cur, {
    subtitle: `${span}, compared with ${fmtDate(prev.from)} to ${fmtDate(prev.to)}`,
    label: "This period", prior, priorLabel: p.compare === "year" ? "Same period last year" : "Previous period",
  });
}

/** "This year's profit" runs from the start of the business's financial year. */
export async function balanceSheet(businessId: string, asAt: string, fyStartMonth = 1): Promise<Report> {
  const yearStart = fyStart(asAt, fyStartMonth);
  const [all, ytd] = await Promise.all([accountBalances(businessId, undefined, asAt), accountBalances(businessId, yearStart, asAt)]);
  return buildBalanceSheet(all, ytd, { subtitle: `At ${fmtDate(asAt)}`, yearLabel: fyStartMonth === 1 ? `${asAt.slice(0, 4)} to date` : `Financial year ${fyName(yearStart)} to date` });
}

/** Open debtors or creditors at a date, counting only payments dated on or before it. */
export async function aged(businessId: string, kind: "receivables" | "payables", asAt: string): Promise<Report> {
  const T = schema;
  const paidAsAt = db.select({ partyId: T.cashEntries.sourceId, paid: sql<string>`sum(${T.cashEntries.moneyIn} + ${T.cashEntries.moneyOut})`.as("paid_as_at_date") })
    .from(T.cashEntries)
    .where(and(eq(T.cashEntries.businessId, businessId), eq(T.cashEntries.sourceType, "party_payment"), lte(T.cashEntries.date, asAt)))
    .groupBy(T.cashEntries.sourceId).as("paid_as_at");
  const rows = await db.select({ name: T.parties.name, date: T.parties.date, dueDate: T.parties.dueDate, amount: T.parties.amount, paid: paidAsAt.paid })
    .from(T.parties)
    .leftJoin(paidAsAt, eq(paidAsAt.partyId, sql`${T.parties.id}::text`))
    .where(and(eq(T.parties.businessId, businessId), eq(T.parties.kind, kind === "receivables" ? "Debtor" : "Creditor"), lte(T.parties.date, asAt)));
  const balances = await accountBalances(businessId, undefined, asAt);
  const ledger = balances.find((b) => b.code === (kind === "receivables" ? ACC.receivable : ACC.payable))?.balance ?? 0;
  return buildAgedReport(
    rows.map((r) => ({ name: r.name, date: r.date, dueDate: r.dueDate, outstanding: r2(toNum(r.amount) - toNum(r.paid)) })),
    { kind, asAt, subtitle: `At ${fmtDate(asAt)}`, ledger },
  );
}

export async function runReport(businessId: string, id: ReportId, p: ReportParams, fyStartMonth = 1): Promise<Report> {
  switch (id) {
    case "profit-and-loss": return profitAndLoss(businessId, p);
    case "balance-sheet": return balanceSheet(businessId, p.to, fyStartMonth);
    case "aged-receivables": return aged(businessId, "receivables", p.to);
    case "aged-payables": return aged(businessId, "payables", p.to);
  }
}
