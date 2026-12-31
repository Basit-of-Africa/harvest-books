import "server-only";
import { and, asc, eq, inArray, like, or, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { ACC, accountIds, seedChart } from "./accounts";
import { seal, unseal } from "./crypto";
import { r2, toNum } from "./format";
import { computeLine, DEFAULT_PAYROLL_SETTINGS, lastDayOf, periodLabel, runTotals, yearRows, type PayrollSettings, type RunTotals, type YearLine } from "./payroll-math";
import { postBookRecord, unpostBookRecord, writeJournal } from "./posting";

type Business = typeof schema.businesses.$inferSelect;
export type Employee = typeof schema.employees.$inferSelect;
export type Run = typeof schema.payrollRuns.$inferSelect;
export type Line = typeof schema.payrollLines.$inferSelect;

export type Sensitive = { tin?: string; rsaPin?: string; pfa?: string; nhfNumber?: string; bankName?: string; accountNumber?: string; accountName?: string };
export const readSensitive = (e: Pick<Employee, "sensitive">): Sensitive => { try { return e.sensitive ? JSON.parse(unseal(e.sensitive)) : {}; } catch { return {}; } };
export const sealSensitive = (s: Sensitive) => {
  const clean = Object.fromEntries(Object.entries(s).filter(([, v]) => v && String(v).trim()).map(([k, v]) => [k, String(v).trim()]));
  return Object.keys(clean).length ? seal(JSON.stringify(clean)) : "";
};
/** "0123456789" → "••••6789" */
export const masked = (v?: string) => (v ? `••••${v.slice(-4)}` : "");

export const payrollSettings = (b: Pick<Business, "payrollSettings">): PayrollSettings => ({ ...DEFAULT_PAYROLL_SETTINGS, ...(b.payrollSettings ?? {}) });

export const REMIT_KINDS = ["paye", "pension", "nhf", "nsitf", "other"] as const;
export type RemitKind = (typeof REMIT_KINDS)[number] | "net";
export const REMIT: Record<RemitKind, { label: string; to: string; account: string; amount: (t: RunTotals) => number }> = {
  net: { label: "Net salaries", to: "staff bank accounts", account: ACC.netPay, amount: (t) => t.net },
  paye: { label: "PAYE", to: "each state's internal revenue service", account: ACC.paye, amount: (t) => t.paye },
  pension: { label: "Pension", to: "each employee's pension fund administrator", account: ACC.pensionPayable, amount: (t) => r2(t.pensionEmployee + t.pensionEmployer) },
  nhf: { label: "NHF", to: "the Federal Mortgage Bank of Nigeria", account: ACC.nhfPayable, amount: (t) => t.nhf },
  nsitf: { label: "NSITF", to: "the Nigeria Social Insurance Trust Fund", account: ACC.nsitfPayable, amount: (t) => t.nsitf },
  other: { label: "Other deductions", to: "whoever each deduction is owed to", account: ACC.otherDeductions, amount: (t) => t.otherDeductions },
};
const cashSource = (kind: RemitKind) => (kind === "net" ? "payrun_pay" : "payrun_remit");
const cashSourceId = (runId: string, kind: RemitKind) => (kind === "net" ? runId : `${runId}:${kind}`);

/* ---------- employees ---------- */

export async function listEmployees(businessId: string) {
  return db.select().from(schema.employees).where(eq(schema.employees.businessId, businessId)).orderBy(asc(schema.employees.name));
}
export async function getEmployee(businessId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [e] = await db.select().from(schema.employees).where(and(eq(schema.employees.id, id), eq(schema.employees.businessId, businessId))).limit(1);
  return e ?? null;
}
/** On the payroll for a month: started by its last day, and not left before its first. */
export const activeIn = (e: Pick<Employee, "startDate" | "endDate">, period: string) =>
  (!e.startDate || e.startDate <= lastDayOf(period)) && (!e.endDate || e.endDate >= `${period}-01`);

/* ---------- runs ---------- */

export async function getRun(businessId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await db.select().from(schema.payrollRuns).where(and(eq(schema.payrollRuns.id, id), eq(schema.payrollRuns.businessId, businessId))).limit(1);
  return r ?? null;
}
export async function runLines(businessId: string, runId: string) {
  return db.select().from(schema.payrollLines).where(and(eq(schema.payrollLines.businessId, businessId), eq(schema.payrollLines.runId, runId))).orderBy(asc(schema.payrollLines.name));
}

function lineFrom(e: Employee, s: PayrollSettings, keep?: Pick<Line, "oneOff" | "oneOffNote" | "otherDeductions" | "deductionNote">) {
  const input = {
    basic: toNum(e.basic), housing: toNum(e.housing), transport: toNum(e.transport), otherAllowances: toNum(e.otherAllowances),
    oneOff: toNum(keep?.oneOff), otherDeductions: toNum(keep?.otherDeductions),
    annualRent: toNum(e.annualRent), annualReliefs: toNum(e.annualReliefs), pension: e.pension, nhf: e.nhf,
  };
  const c = computeLine(input, s);
  return {
    employeeId: e.id, name: e.name, staffId: e.staffId, taxState: e.taxState,
    basic: input.basic, housing: input.housing, transport: input.transport, otherAllowances: input.otherAllowances,
    oneOff: input.oneOff, oneOffNote: keep?.oneOffNote ?? "", otherDeductions: c.otherDeductions, deductionNote: keep?.deductionNote ?? "",
    annualRent: input.annualRent, annualReliefs: input.annualReliefs, pensionOn: e.pension, nhfOn: e.nhf,
    gross: c.gross, pensionEmployee: c.pensionEmployee, pensionEmployer: c.pensionEmployer, nhf: c.nhf, rentRelief: c.rentRelief,
    chargeable: c.chargeable, paye: c.paye, exempt: c.exempt, nsitf: c.nsitf, net: c.net, employerCost: c.employerCost,
  };
}

/** Lock a draft run for changes, or fail with a plain reason. */
async function lockDraft(tx: Tx, businessId: string, runId: string) {
  const [run] = await tx.select().from(schema.payrollRuns).where(and(eq(schema.payrollRuns.id, runId), eq(schema.payrollRuns.businessId, businessId))).for("update").limit(1);
  if (!run) throw new Error("That payroll no longer exists.");
  if (run.status !== "draft") throw new Error("This payroll is approved. Undo the approval to change it.");
  return run;
}

export async function createRun(b: Business, period: string, payDate: string, userId: string) {
  const s = payrollSettings(b);
  const staff = (await listEmployees(b.id)).filter((e) => activeIn(e, period));
  if (!staff.length) throw new Error(`No staff are on the payroll for ${periodLabel(period)}. Add employees first, with a start date on or before the end of the month.`);
  return db.transaction(async (tx) => {
    const [run] = await tx.insert(schema.payrollRuns).values({ businessId: b.id, period, payDate, settings: s, createdBy: userId }).onConflictDoNothing().returning();
    if (!run) throw new Error(`There is already a payroll for ${periodLabel(period)}.`);
    await tx.insert(schema.payrollLines).values(staff.map((e) => ({ businessId: b.id, runId: run.id, ...lineFrom(e, s) })));
    return run;
  });
}

/** Refresh a draft from current employee records and rates, keeping this month's one-off pay and deductions. */
export async function refreshRun(b: Business, runId: string) {
  const s = payrollSettings(b);
  await db.transaction(async (tx) => {
    const run = await lockDraft(tx, b.id, runId);
    const old = await tx.select().from(schema.payrollLines).where(eq(schema.payrollLines.runId, run.id));
    const keep = new Map(old.map((l) => [l.employeeId, l]));
    const staff = (await tx.select().from(schema.employees).where(eq(schema.employees.businessId, b.id))).filter((e) => activeIn(e, run.period) || keep.has(e.id));
    await tx.delete(schema.payrollLines).where(eq(schema.payrollLines.runId, run.id));
    if (staff.length) await tx.insert(schema.payrollLines).values(staff.map((e) => ({ businessId: b.id, runId: run.id, ...lineFrom(e, s, keep.get(e.id)) })));
    await tx.update(schema.payrollRuns).set({ settings: s }).where(eq(schema.payrollRuns.id, run.id));
  });
}

export async function updateLine(b: Business, runId: string, lineId: string, v: { oneOff: number; oneOffNote: string; otherDeductions: number; deductionNote: string }) {
  await db.transaction(async (tx) => {
    const run = await lockDraft(tx, b.id, runId);
    const [line] = await tx.select().from(schema.payrollLines).where(and(eq(schema.payrollLines.id, lineId), eq(schema.payrollLines.runId, run.id))).limit(1);
    if (!line) throw new Error("That line is no longer on this payroll.");
    const [e] = await tx.select().from(schema.employees).where(eq(schema.employees.id, line.employeeId)).limit(1);
    // Recalculate from the figures already on the line, so editing a bonus doesn't silently pull in other salary changes.
    const asEmp = { ...e, basic: line.basic, housing: line.housing, transport: line.transport, otherAllowances: line.otherAllowances, annualRent: line.annualRent, annualReliefs: line.annualReliefs, pension: line.pensionOn, nhf: line.nhfOn, name: line.name, staffId: line.staffId, taxState: line.taxState };
    await tx.update(schema.payrollLines).set(lineFrom(asEmp, run.settings, { ...v, oneOff: r2(v.oneOff), otherDeductions: r2(v.otherDeductions) })).where(eq(schema.payrollLines.id, line.id));
  });
}

export async function removeLine(b: Business, runId: string, lineId: string) {
  await db.transaction(async (tx) => {
    const run = await lockDraft(tx, b.id, runId);
    await tx.delete(schema.payrollLines).where(and(eq(schema.payrollLines.id, lineId), eq(schema.payrollLines.runId, run.id)));
  });
}

export async function deleteRun(b: Business, runId: string) {
  await db.transaction(async (tx) => {
    const run = await lockDraft(tx, b.id, runId);
    await tx.delete(schema.payrollRuns).where(eq(schema.payrollRuns.id, run.id));
  });
}

/** Approve: one journal for the month. Salaries are an expense; what is owed to staff and the authorities becomes a liability. */
export async function approveRun(b: Business, runId: string, userId: string) {
  await db.transaction(async (tx) => {
    const run = await lockDraft(tx, b.id, runId);
    const lines = await tx.select().from(schema.payrollLines).where(eq(schema.payrollLines.runId, run.id));
    if (!lines.length) throw new Error("There is no one on this payroll.");
    await seedChart(tx, b.id); // older businesses get the payroll accounts the first time they need them
    const t = runTotals(lines);
    await writeJournal(tx, b.id, "payrun", run.id, run.payDate, `Staff payroll, ${periodLabel(run.period)}`, [
      { code: ACC.wages, debit: t.gross }, { code: ACC.employerPension, debit: t.pensionEmployer }, { code: ACC.nsitfExpense, debit: t.nsitf },
      { code: ACC.paye, credit: t.paye }, { code: ACC.pensionPayable, credit: r2(t.pensionEmployee + t.pensionEmployer) }, { code: ACC.nhfPayable, credit: t.nhf },
      { code: ACC.nsitfPayable, credit: t.nsitf }, { code: ACC.otherDeductions, credit: t.otherDeductions }, { code: ACC.netPay, credit: t.net },
    ]);
    await tx.update(schema.payrollRuns).set({ status: "approved", approvedAt: new Date(), approvedBy: userId }).where(eq(schema.payrollRuns.id, run.id));
  });
}

export async function unapproveRun(b: Business, runId: string) {
  await db.transaction(async (tx) => {
    const [run] = await tx.select().from(schema.payrollRuns).where(and(eq(schema.payrollRuns.id, runId), eq(schema.payrollRuns.businessId, b.id))).for("update").limit(1);
    if (!run || run.status !== "approved") throw new Error("This payroll isn't approved.");
    if ((await runPayments(tx, b.id, run.id)).length) throw new Error("Payments are recorded for this payroll. Undo them first.");
    await tx.delete(schema.journalEntries).where(and(eq(schema.journalEntries.businessId, b.id), eq(schema.journalEntries.sourceType, "payrun"), eq(schema.journalEntries.sourceId, run.id)));
    await tx.update(schema.payrollRuns).set({ status: "draft", approvedAt: null, approvedBy: null }).where(eq(schema.payrollRuns.id, run.id));
  });
}

/* ---------- payments: net pay and remittances, as cash book lines against the liability accounts ---------- */

export async function runPayments(conn: typeof db | Tx, businessId: string, runId: string) {
  const rows = await conn.select().from(schema.cashEntries).where(and(eq(schema.cashEntries.businessId, businessId),
    or(and(eq(schema.cashEntries.sourceType, "payrun_pay"), eq(schema.cashEntries.sourceId, runId)), and(eq(schema.cashEntries.sourceType, "payrun_remit"), like(schema.cashEntries.sourceId, `${runId}:%`)))));
  return rows.map((r) => ({ ...r, kind: (r.sourceType === "payrun_pay" ? "net" : r.sourceId!.split(":")[1]) as RemitKind }));
}

export async function recordRunPayment(b: Business, runId: string, kind: RemitKind, date: string, ref: string, userId: string) {
  await db.transaction(async (tx) => {
    const [run] = await tx.select().from(schema.payrollRuns).where(and(eq(schema.payrollRuns.id, runId), eq(schema.payrollRuns.businessId, b.id))).for("update").limit(1);
    if (!run) throw new Error("That payroll no longer exists.");
    if (run.status !== "approved") throw new Error("Approve the payroll before recording payments.");
    if ((await runPayments(tx, b.id, run.id)).some((p) => p.kind === kind)) throw new Error(`${REMIT[kind].label} for ${periodLabel(run.period)} is already recorded as paid.`);
    const amount = REMIT[kind].amount(runTotals(await tx.select().from(schema.payrollLines).where(eq(schema.payrollLines.runId, run.id))));
    if (!(amount > 0)) throw new Error(`There is no ${REMIT[kind].label} to pay for this payroll.`);
    const ids = await accountIds(tx, b.id);
    const [c] = await tx.insert(schema.cashEntries).values({
      businessId: b.id, sourceType: cashSource(kind), sourceId: cashSourceId(run.id, kind), date, ref: ref.slice(0, 80),
      description: kind === "net" ? `Salaries, ${periodLabel(run.period)}` : `${REMIT[kind].label} remittance, ${periodLabel(run.period)}`,
      moneyOut: amount, accountId: ids[REMIT[kind].account], createdBy: userId,
    }).returning();
    await postBookRecord(tx, b.id, "cash", c);
  });
}

export async function undoRunPayment(b: Business, runId: string, kind: RemitKind) {
  await db.transaction(async (tx) => {
    const p = (await runPayments(tx, b.id, runId)).find((x) => x.kind === kind);
    if (!p) return;
    await unpostBookRecord(tx, b.id, "cash", p.id);
    await tx.delete(schema.cashEntries).where(eq(schema.cashEntries.id, p.id));
  });
}

/** Totals per run for the overview, with what has been paid. */
export async function runSummaries(businessId: string) {
  const runs = await db.select().from(schema.payrollRuns).where(eq(schema.payrollRuns.businessId, businessId)).orderBy(sql`${schema.payrollRuns.period} desc`).limit(36);
  if (!runs.length) return [];
  const lines = await db.select().from(schema.payrollLines).where(inArray(schema.payrollLines.runId, runs.map((r) => r.id)));
  const pays = await db.select({ sourceType: schema.cashEntries.sourceType, sourceId: schema.cashEntries.sourceId }).from(schema.cashEntries)
    .where(and(eq(schema.cashEntries.businessId, businessId), inArray(schema.cashEntries.sourceType, ["payrun_pay", "payrun_remit"])));
  return runs.map((r) => {
    const mine = lines.filter((l) => l.runId === r.id);
    const t = runTotals(mine);
    const paid = new Set(pays.filter((p) => p.sourceId === r.id || p.sourceId?.startsWith(`${r.id}:`)).map((p) => (p.sourceType === "payrun_pay" ? "net" : p.sourceId!.split(":")[1])));
    const owing = (["net", ...REMIT_KINDS] as RemitKind[]).filter((k) => REMIT[k].amount(t) > 0 && !paid.has(k));
    return { ...r, staff: mine.length, totals: t, paid, owing };
  });
}

/** Approved payroll lines for a calendar year, for the annual PAYE return and the ITF estimate. */
export async function yearSummary(businessId: string, year: number) {
  const rows = await db.select({ l: schema.payrollLines, period: schema.payrollRuns.period }).from(schema.payrollLines)
    .innerJoin(schema.payrollRuns, eq(schema.payrollRuns.id, schema.payrollLines.runId))
    .where(and(eq(schema.payrollRuns.businessId, businessId), eq(schema.payrollRuns.status, "approved"), like(schema.payrollRuns.period, `${year}-%`)));
  const lines: YearLine[] = rows.map(({ l, period }) => ({ employeeId: l.employeeId, name: l.name, staffId: l.staffId, taxState: l.taxState, period, gross: toNum(l.gross), pensionEmployee: toNum(l.pensionEmployee), nhf: toNum(l.nhf), rentRelief: toNum(l.rentRelief), paye: toNum(l.paye), employerCost: toNum(l.employerCost) }));
  const perMonth = new Map<string, number>();
  for (const l of lines) perMonth.set(l.period, (perMonth.get(l.period) ?? 0) + 1);
  const [{ income }] = await db.select({ income: sql<string>`coalesce(sum(${schema.journalLines.credit} - ${schema.journalLines.debit}), 0)` }).from(schema.journalLines)
    .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
    .innerJoin(schema.accounts, eq(schema.accounts.id, schema.journalLines.accountId))
    .where(and(eq(schema.journalEntries.businessId, businessId), eq(schema.accounts.type, "income"), sql`${schema.journalEntries.date} between ${`${year}-01-01`} and ${`${year}-12-31`}`));
  const empIds = [...new Set(lines.map((l) => l.employeeId))];
  const emps = empIds.length ? await db.select().from(schema.employees).where(and(eq(schema.employees.businessId, businessId), inArray(schema.employees.id, empIds))) : [];
  const tin = new Map(emps.map((e) => [e.id, readSensitive(e).tin ?? ""]));
  return {
    year, rows: yearRows(lines).map((r) => ({ ...r, tin: tin.get(r.employeeId) ?? "" })), months: perMonth.size,
    maxStaff: Math.max(0, ...perMonth.values()), totalGross: r2(lines.reduce((s, l) => s + l.gross, 0)), turnover: r2(toNum(income)),
  };
}
