import "server-only";
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { ACC, accountIds, seedChart } from "./accounts";
import { r2, toNum, todayISO } from "./format";
import { postBookRecord, unpostBookRecord, writeJournal } from "./posting";
import { dueDate21, monthBounds, vatPosition, whtAmount, whtRate } from "./tax-math";
import { periodLabel } from "./payroll-math";

type Business = typeof schema.businesses.$inferSelect;
const T = schema;

/** Journals that move VAT between accounts rather than create it: payments (cash) and our own filings. */
const NOT_VAT_SOURCES = ["cash", "vatfile"];

export type VatLine = { date: string; memo: string; sourceType: string; sourceId: string; output: number; input: number };

/** The VAT the month's sales, purchases and invoices created, line by line, straight from the ledger. */
export async function vatLines(businessId: string, period: string): Promise<VatLine[]> {
  const { from, to } = monthBounds(period);
  const ids = await accountIds(db, businessId);
  const out = ids[ACC.outputVat], inp = ids[ACC.inputVat];
  if (!out || !inp) return [];
  const rows = await db.select({
    date: T.journalEntries.date, memo: T.journalEntries.memo, sourceType: T.journalEntries.sourceType, sourceId: T.journalEntries.sourceId,
    output: sql<string>`sum(case when ${T.journalLines.accountId} = ${out} then ${T.journalLines.credit} - ${T.journalLines.debit} else 0 end)`,
    input: sql<string>`sum(case when ${T.journalLines.accountId} = ${inp} then ${T.journalLines.debit} - ${T.journalLines.credit} else 0 end)`,
  }).from(T.journalLines).innerJoin(T.journalEntries, eq(T.journalEntries.id, T.journalLines.entryId))
    .where(and(eq(T.journalEntries.businessId, businessId), gte(T.journalEntries.date, from), lte(T.journalEntries.date, to),
      notInArray(T.journalEntries.sourceType, NOT_VAT_SOURCES), inArray(T.journalLines.accountId, [out, inp])))
    .groupBy(T.journalEntries.id).orderBy(asc(T.journalEntries.date), asc(T.journalEntries.createdAt));
  return rows.map((r) => ({ date: String(r.date), memo: r.memo, sourceType: r.sourceType, sourceId: r.sourceId, output: r2(toNum(r.output)), input: r2(toNum(r.input)) }))
    .filter((r) => r.output || r.input);
}

/** Credit carried into this month from the latest return filed before it. */
async function creditBefore(businessId: string, period: string) {
  const [prev] = await db.select().from(T.vatReturns).where(and(eq(T.vatReturns.businessId, businessId), lt(T.vatReturns.period, period))).orderBy(desc(T.vatReturns.period)).limit(1);
  return prev ? toNum(prev.creditCarriedForward) : 0;
}

export async function vatPayment(businessId: string, returnId: string) {
  const [p] = await db.select().from(T.cashEntries).where(and(eq(T.cashEntries.businessId, businessId), eq(T.cashEntries.sourceType, "vat_pay"), eq(T.cashEntries.sourceId, returnId))).limit(1);
  return p ?? null;
}

/** Everything the VAT page needs for one month. A filed return shows the figures as filed. */
export async function vatMonth(businessId: string, period: string) {
  const lines = await vatLines(businessId, period);
  const output = r2(lines.reduce((s, l) => s + l.output, 0)), input = r2(lines.reduce((s, l) => s + l.input, 0));
  const [filed] = await db.select().from(T.vatReturns).where(and(eq(T.vatReturns.businessId, businessId), eq(T.vatReturns.period, period))).limit(1);
  const live = vatPosition(output, input, await creditBefore(businessId, period));
  const changedSinceFiling = !!filed && (r2(toNum(filed.output)) !== output || r2(toNum(filed.input)) !== input);
  const [later] = await db.select({ id: T.vatReturns.id }).from(T.vatReturns).where(and(eq(T.vatReturns.businessId, businessId), gt(T.vatReturns.period, period))).limit(1);
  return { period, due: dueDate21(period), lines, live, filed: filed ?? null, changedSinceFiling, laterFiled: !!later, payment: filed ? await vatPayment(businessId, filed.id) : null };
}

/**
 * File a month: record the figures and move its input VAT across to the output VAT account, so the output VAT
 * account then shows what is owed (or, with a credit, a debit balance that later months use up).
 */
export async function fileVat(b: Business, period: string, reference: string, userId: string) {
  if (period >= todayISO().slice(0, 7)) throw new Error("A month can only be filed once it has ended.");
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"vat:" + b.id}))`);
    const [dup] = await tx.select({ id: T.vatReturns.id }).from(T.vatReturns).where(and(eq(T.vatReturns.businessId, b.id), eq(T.vatReturns.period, period))).limit(1);
    if (dup) throw new Error(`${periodLabel(period)} is already filed.`);
    const [later] = await tx.select({ p: T.vatReturns.period }).from(T.vatReturns).where(and(eq(T.vatReturns.businessId, b.id), gt(T.vatReturns.period, period))).limit(1);
    if (later) throw new Error(`${periodLabel(later.p)} is already filed. Undo later returns first, so credits carry forward in order.`);
    await seedChart(tx, b.id);
    const lines = await vatLines(b.id, period);
    const pos = vatPosition(lines.reduce((s, l) => s + l.output, 0), lines.reduce((s, l) => s + l.input, 0), await creditBefore(b.id, period));
    const [row] = await tx.insert(T.vatReturns).values({
      businessId: b.id, period, output: pos.output, input: pos.input, creditBroughtForward: pos.creditBroughtForward,
      payable: pos.payable, creditCarriedForward: pos.creditCarriedForward, reference: reference.slice(0, 80), filedBy: userId,
    }).returning();
    await writeJournal(tx, b.id, "vatfile", row.id, monthBounds(period).to, `VAT return ${periodLabel(period)}: input VAT set against output VAT`, [
      { code: ACC.outputVat, debit: pos.input }, { code: ACC.inputVat, credit: pos.input },
    ]);
  });
}

export async function undoVat(b: Business, returnId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(T.vatReturns).where(and(eq(T.vatReturns.id, returnId), eq(T.vatReturns.businessId, b.id))).limit(1);
    if (!row) return;
    const [later] = await tx.select({ id: T.vatReturns.id }).from(T.vatReturns).where(and(eq(T.vatReturns.businessId, b.id), gt(T.vatReturns.period, row.period))).limit(1);
    if (later) throw new Error("Undo the later returns first.");
    const [paid] = await tx.select({ id: T.cashEntries.id }).from(T.cashEntries).where(and(eq(T.cashEntries.businessId, b.id), eq(T.cashEntries.sourceType, "vat_pay"), eq(T.cashEntries.sourceId, row.id))).limit(1);
    if (paid) throw new Error("Undo the payment first.");
    await writeJournal(tx, b.id, "vatfile", row.id, monthBounds(row.period).to, "", []);
    await tx.delete(T.vatReturns).where(eq(T.vatReturns.id, row.id));
  });
}

export async function payVat(b: Business, returnId: string, date: string, ref: string, userId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(T.vatReturns).where(and(eq(T.vatReturns.id, returnId), eq(T.vatReturns.businessId, b.id))).for("update").limit(1);
    if (!row) throw new Error("That return no longer exists.");
    if (!(toNum(row.payable) > 0)) throw new Error("There is no VAT to pay for this month.");
    const [dup] = await tx.select({ id: T.cashEntries.id }).from(T.cashEntries).where(and(eq(T.cashEntries.businessId, b.id), eq(T.cashEntries.sourceType, "vat_pay"), eq(T.cashEntries.sourceId, row.id))).limit(1);
    if (dup) throw new Error("This VAT is already recorded as paid.");
    const ids = await accountIds(tx, b.id);
    const [c] = await tx.insert(T.cashEntries).values({ businessId: b.id, sourceType: "vat_pay", sourceId: row.id, date, ref: ref.slice(0, 80), description: `VAT payment, ${periodLabel(row.period)}`, moneyOut: toNum(row.payable), accountId: ids[ACC.outputVat], createdBy: userId }).returning();
    await postBookRecord(tx, b.id, "cash", c);
  });
}

/* ---------- withholding tax ---------- */

export type WhtRow = { id: string; date: string; party: string; what: string; base: number; rate: number; wht: number };

/** Tax we kept back from suppliers this month (owed to the NRS) and tax customers kept back from us (credit notes). */
export async function whtMonth(businessId: string, period: string) {
  const { from, to } = monthBounds(period);
  const [buys, sells] = await Promise.all([
    db.select().from(T.purchases).where(and(eq(T.purchases.businessId, businessId), gte(T.purchases.date, from), lte(T.purchases.date, to), ne(T.purchases.whtType, "None"))).orderBy(asc(T.purchases.date)),
    db.select().from(T.sales).where(and(eq(T.sales.businessId, businessId), gte(T.sales.date, from), lte(T.sales.date, to), ne(T.sales.whtType, "None"))).orderBy(asc(T.sales.date)),
  ]);
  const deducted: WhtRow[] = buys.map((r) => { const base = r2(toNum(r.quantity) * toNum(r.unitCost)); return { id: r.id, date: String(r.date), party: r.supplier, what: r.item, base, rate: whtRate(r.whtType), wht: whtAmount(base, r.whtType) }; }).filter((r) => r.wht > 0);
  const suffered: WhtRow[] = sells.map((r) => { const base = r2(toNum(r.quantity) * toNum(r.unitPrice)); return { id: r.id, date: String(r.date), party: r.customer, what: r.product, base, rate: whtRate(r.whtType), wht: whtAmount(base, r.whtType) }; }).filter((r) => r.wht > 0);
  const [payment] = await db.select().from(T.cashEntries).where(and(eq(T.cashEntries.businessId, businessId), eq(T.cashEntries.sourceType, "wht_remit"), eq(T.cashEntries.sourceId, period))).limit(1);
  return { period, due: dueDate21(period), deducted, suffered, totalDeducted: r2(deducted.reduce((s, r) => s + r.wht, 0)), totalSuffered: r2(suffered.reduce((s, r) => s + r.wht, 0)), payment: payment ?? null };
}

export async function payWht(b: Business, period: string, date: string, ref: string, userId: string) {
  const m = await whtMonth(b.id, period);
  if (!(m.totalDeducted > 0)) throw new Error("No withholding tax was deducted this month.");
  if (m.payment) throw new Error("This month's withholding tax is already recorded as paid.");
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"wht:" + b.id + period}))`);
    const [dup] = await tx.select({ id: T.cashEntries.id }).from(T.cashEntries).where(and(eq(T.cashEntries.businessId, b.id), eq(T.cashEntries.sourceType, "wht_remit"), eq(T.cashEntries.sourceId, period))).limit(1);
    if (dup) throw new Error("This month's withholding tax is already recorded as paid.");
    await seedChart(tx, b.id);
    const ids = await accountIds(tx, b.id);
    const [c] = await tx.insert(T.cashEntries).values({ businessId: b.id, sourceType: "wht_remit", sourceId: period, date, ref: ref.slice(0, 80), description: `Withholding tax remittance, ${periodLabel(period)}`, moneyOut: m.totalDeducted, accountId: ids[ACC.whtPayable], createdBy: userId }).returning();
    await postBookRecord(tx, b.id, "cash", c);
  });
}

/** Undo a recorded VAT or WHT payment. */
export async function undoTaxPayment(b: Business, sourceType: "vat_pay" | "wht_remit", sourceId: string) {
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(T.cashEntries).where(and(eq(T.cashEntries.businessId, b.id), eq(T.cashEntries.sourceType, sourceType), eq(T.cashEntries.sourceId, sourceId))).limit(1);
    if (!p) return;
    await unpostBookRecord(tx, b.id, "cash", p.id);
    await tx.delete(T.cashEntries).where(eq(T.cashEntries.id, p.id));
  });
}

/** Status of recent months for the overview. */
export async function taxOverview(businessId: string, periods: string[]) {
  const returns = await db.select().from(T.vatReturns).where(and(eq(T.vatReturns.businessId, businessId), inArray(T.vatReturns.period, periods)));
  const pays = await db.select({ sourceType: T.cashEntries.sourceType, sourceId: T.cashEntries.sourceId }).from(T.cashEntries)
    .where(and(eq(T.cashEntries.businessId, businessId), inArray(T.cashEntries.sourceType, ["vat_pay", "wht_remit"])));
  return Promise.all(periods.map(async (p) => {
    const ret = returns.find((r) => r.period === p) ?? null;
    const lines = ret ? null : await vatLines(businessId, p);
    const wht = await whtMonth(businessId, p);
    return {
      period: p, due: dueDate21(p), filed: ret,
      vatPaid: !!ret && pays.some((x) => x.sourceType === "vat_pay" && x.sourceId === ret.id),
      draftOutput: lines ? r2(lines.reduce((s, l) => s + l.output, 0)) : null, draftInput: lines ? r2(lines.reduce((s, l) => s + l.input, 0)) : null,
      whtDue: wht.totalDeducted, whtPaid: !!wht.payment,
    };
  }));
}
