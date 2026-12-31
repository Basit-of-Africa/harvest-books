"use server";
import { requireModule } from "@/lib/module-guard";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireBusiness } from "@/lib/auth";
import { attempt, back, str } from "@/lib/flash";
import { isISODate, r2, toNum, todayISO } from "@/lib/format";
import { isState } from "@/lib/ng-states";
import { DEFAULT_PAYROLL_SETTINGS, isPeriod, lastDayOf, periodLabel } from "@/lib/payroll-math";
import {
  approveRun, createRun, deleteRun, getEmployee, getRun, listEmployees, readSensitive, runLines, recordRunPayment, refreshRun, removeLine, REMIT, sealSensitive,
  unapproveRun, undoRunPayment, updateLine, type RemitKind,
} from "@/lib/payroll";
import { audit, countRecent, recordAttempt } from "@/lib/security";
import { mailConfigured, sendMail } from "@/lib/mail";
import { payslipsPdf } from "@/lib/payslip";

const money = (fd: FormData, k: string, max = 1e10) => { const n = r2(toNum(str(fd, k).replace(/[₦,\s]/g, ""))); return n > 0 && n < max ? n : 0; };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function saveEmployee(fd: FormData) {
  const ctx = await requireModule("payroll", "accountant");
  const id = str(fd, "id");
  const path = `/payroll/employees/${id || "new"}`;
  const name = str(fd, "name").slice(0, 120);
  if (!name) back(path, "err", "Enter the employee's name.");
  const email = str(fd, "email").slice(0, 200);
  if (email && !EMAIL.test(email)) back(path, "err", "That email address doesn't look right.");
  const taxState = str(fd, "taxState");
  if (taxState && !isState(taxState)) back(path, "err", "Choose the state the employee lives in.");
  const startDate = str(fd, "startDate"), endDate = str(fd, "endDate");
  if (startDate && !isISODate(startDate)) back(path, "err", "Enter a valid start date.");
  if (endDate && (!isISODate(endDate) || (startDate && endDate < startDate))) back(path, "err", "The leaving date must be a valid date after the start date.");
  const basic = money(fd, "basic");
  if (!basic) back(path, "err", "Enter the monthly basic salary.");
  const digits = (k: string, n: number) => str(fd, k).replace(/\D/g, "").slice(0, n);
  const accountNumber = digits("accountNumber", 10);
  if (accountNumber && accountNumber.length !== 10) back(path, "err", "A Nigerian bank account number (NUBAN) has 10 digits.");
  const existing = id ? await getEmployee(ctx.business.id, id) : null;
  if (id && !existing) back("/payroll/employees", "err", "That employee no longer exists.");
  // Blank sensitive fields keep what is saved, so editing a salary doesn't wipe a bank account the form never showed.
  const cur = existing ? readSensitive(existing) : {};
  const pick = (k: keyof typeof cur, v: string) => (v ? v : cur[k] ?? "");
  const sensitive = sealSensitive({
    tin: pick("tin", str(fd, "tin").slice(0, 20)), rsaPin: pick("rsaPin", str(fd, "rsaPin").toUpperCase().replace(/\s/g, "").slice(0, 20)),
    pfa: str(fd, "pfa").slice(0, 80) || cur.pfa, nhfNumber: pick("nhfNumber", str(fd, "nhfNumber").slice(0, 20)),
    bankName: str(fd, "bankName").slice(0, 80) || cur.bankName, accountNumber: pick("accountNumber", accountNumber), accountName: str(fd, "accountName").slice(0, 120) || cur.accountName,
  });
  const values = {
    name, email, staffId: str(fd, "staffId").slice(0, 40), phone: str(fd, "phone").slice(0, 40), jobTitle: str(fd, "jobTitle").slice(0, 80), taxState,
    startDate: startDate || null, endDate: endDate || null,
    basic, housing: money(fd, "housing"), transport: money(fd, "transport"), otherAllowances: money(fd, "otherAllowances"),
    annualRent: money(fd, "annualRent"), annualReliefs: money(fd, "annualReliefs"),
    pension: fd.get("pension") === "on", nhf: fd.get("nhf") === "on", sensitive,
  };
  let newId = id;
  if (existing) await db.update(schema.employees).set(values).where(and(eq(schema.employees.id, id), eq(schema.employees.businessId, ctx.business.id)));
  else newId = (await db.insert(schema.employees).values({ businessId: ctx.business.id, ...values }).returning({ id: schema.employees.id }))[0].id;
  await audit({ action: existing ? "payroll.employee_updated" : "payroll.employee_added", userId: ctx.user.id, businessId: ctx.business.id, target: newId });
  revalidatePath("/payroll", "layout");
  back(`/payroll/employees/${newId}`, "ok", existing ? "Employee saved. Draft payrolls pick up the change when you refresh them." : "Employee added.");
}

/** Clear one sealed field, since a blank box keeps the saved value. */
export async function clearEmployeeField(fd: FormData) {
  const ctx = await requireModule("payroll", "accountant");
  const e = await getEmployee(ctx.business.id, str(fd, "id"));
  const field = str(fd, "field");
  if (!e || !["tin", "rsaPin", "nhfNumber", "accountNumber"].includes(field)) back("/payroll/employees", "err", "Nothing to clear.");
  const s = readSensitive(e!);
  delete (s as Record<string, string>)[field];
  await db.update(schema.employees).set({ sensitive: sealSensitive(s) }).where(eq(schema.employees.id, e!.id));
  back(`/payroll/employees/${e!.id}`, "ok", "Cleared.");
}

export async function deleteEmployee(fd: FormData) {
  const ctx = await requireModule("payroll", "accountant");
  const e = await getEmployee(ctx.business.id, str(fd, "id"));
  if (!e) back("/payroll/employees", "err", "That employee no longer exists.");
  const [used] = await db.select({ id: schema.payrollLines.id }).from(schema.payrollLines).where(eq(schema.payrollLines.employeeId, e!.id)).limit(1);
  if (used) back(`/payroll/employees/${e!.id}`, "err", "This person has been paid through payroll, so their record is kept for tax and pension records. Set a leaving date instead.");
  await db.delete(schema.employees).where(eq(schema.employees.id, e!.id));
  await audit({ action: "payroll.employee_deleted", userId: ctx.user.id, businessId: ctx.business.id, target: e!.id });
  revalidatePath("/payroll", "layout");
  back("/payroll/employees", "ok", `${e!.name} deleted.`);
}

export async function startRun(fd: FormData) {
  const ctx = await requireModule("payroll", "accountant");
  const period = str(fd, "period"), payDate = str(fd, "payDate") || (isPeriod(period) ? lastDayOf(period) : "");
  if (!isPeriod(period)) back("/payroll", "err", "Choose the month to pay.");
  if (!isISODate(payDate)) back("/payroll", "err", "Enter a valid pay date.");
  const res = await attempt(() => createRun(ctx.business, period, payDate, ctx.user.id));
  if (!res.ok) back("/payroll", "err", res.error);
  await audit({ action: "payroll.run_created", userId: ctx.user.id, businessId: ctx.business.id, target: res.value.id, meta: { period } });
  revalidatePath("/payroll");
  redirect(`/payroll/${res.value.id}?ok=${encodeURIComponent(`Payroll for ${periodLabel(period)} started. Check each line, add any bonuses or deductions, then approve.`)}`);
}

export async function runAction(fd: FormData) {
  const ctx = await requireModule("payroll", "accountant");
  const runId = str(fd, "runId"), op = str(fd, "op");
  const run = await getRun(ctx.business.id, runId);
  if (!run) back("/payroll", "err", "That payroll no longer exists.");
  const path = `/payroll/${runId}`;
  const label = periodLabel(run!.period);
  const done = (msg: string) => { revalidatePath("/", "layout"); back(path, "ok", msg); };
  const res = await attempt(async () => {
    switch (op) {
      case "refresh": await refreshRun(ctx.business, runId); return "Refreshed from employee records and current rates.";
      case "line": await updateLine(ctx.business, runId, str(fd, "lineId"), { oneOff: money(fd, "oneOff"), oneOffNote: str(fd, "oneOffNote").slice(0, 80), otherDeductions: money(fd, "otherDeductions"), deductionNote: str(fd, "deductionNote").slice(0, 80) }); return "Line updated.";
      case "remove": await removeLine(ctx.business, runId, str(fd, "lineId")); return "Removed from this month's payroll.";
      case "approve":
        await approveRun(ctx.business, runId, ctx.user.id);
        await audit({ action: "payroll.run_approved", userId: ctx.user.id, businessId: ctx.business.id, target: runId, meta: { period: run!.period } });
        return `Payroll for ${label} approved and posted to the books. Record each payment below once it's made.`;
      case "unapprove":
        await unapproveRun(ctx.business, runId);
        await audit({ action: "payroll.run_reopened", userId: ctx.user.id, businessId: ctx.business.id, target: runId });
        return "Approval undone. The payroll is a draft again and its posting is removed.";
      case "pay": {
        const kind = str(fd, "kind") as RemitKind;
        if (!REMIT[kind]) throw new Error("Unknown payment.");
        const date = str(fd, "date") || todayISO();
        if (!isISODate(date)) throw new Error("Enter a valid payment date.");
        await recordRunPayment(ctx.business, runId, kind, date, str(fd, "ref"), ctx.user.id);
        await audit({ action: "payroll.payment_recorded", userId: ctx.user.id, businessId: ctx.business.id, target: runId, meta: { kind } });
        return `${REMIT[kind].label} recorded as paid and added to the cash book.`;
      }
      case "unpay": {
        const kind = str(fd, "kind") as RemitKind;
        if (!REMIT[kind]) throw new Error("Unknown payment.");
        await undoRunPayment(ctx.business, runId, kind);
        await audit({ action: "payroll.payment_undone", userId: ctx.user.id, businessId: ctx.business.id, target: runId, meta: { kind } });
        return `${REMIT[kind].label} payment removed from the cash book.`;
      }
      default: throw new Error("Unknown action.");
    }
  });
  if (!res.ok) back(path, "err", res.error);
  done(res.value);
}

export async function removeRun(fd: FormData) {
  const ctx = await requireModule("payroll", "accountant");
  const runId = str(fd, "runId");
  const res = await attempt(() => deleteRun(ctx.business, runId));
  if (!res.ok) back(`/payroll/${runId}`, "err", res.error);
  await audit({ action: "payroll.run_deleted", userId: ctx.user.id, businessId: ctx.business.id, target: runId });
  revalidatePath("/payroll");
  back("/payroll", "ok", "Draft payroll deleted.");
}

export async function savePayrollSettings(fd: FormData) {
  const ctx = await requireModule("payroll", "owner");
  const pct = (k: string, lo: number, hi: number, def: number) => { const n = toNum(str(fd, k)); return Number.isFinite(n) && n >= lo && n <= hi ? r2(n) : def; };
  const D = DEFAULT_PAYROLL_SETTINGS;
  const s = {
    pensionEmployee: pct("pensionEmployee", 8, 30, D.pensionEmployee), pensionEmployer: pct("pensionEmployer", 10, 30, D.pensionEmployer),
    nhfRate: pct("nhfRate", 0, 10, D.nhfRate), nsitf: fd.get("nsitf") === "on", nsitfRate: pct("nsitfRate", 0, 5, D.nsitfRate),
    minimumWage: pct("minimumWage", 1, 10_000_000, D.minimumWage),
  };
  await db.update(schema.businesses).set({ payrollSettings: s }).where(eq(schema.businesses.id, ctx.business.id));
  await audit({ action: "payroll.settings_saved", userId: ctx.user.id, businessId: ctx.business.id, meta: s });
  revalidatePath("/payroll");
  back("/payroll#rates", "ok", "Payroll rates saved. They apply to new payrolls, and to drafts when you refresh them.");
}

export async function emailPayslips(fd: FormData) {
  const ctx = await requireModule("payroll", "accountant");
  const runId = str(fd, "runId");
  const path = `/payroll/${runId}`;
  const run = await getRun(ctx.business.id, runId);
  if (!run || run.status !== "approved") back(path, "err", "Approve the payroll before sending payslips.");
  if (!mailConfigured()) back(path, "err", "Email sending is not set up on this server.");
  const key = `payslips:${runId}`;
  if ((await countRecent(key, 10)) > 0) back(path, "err", "Payslips for this payroll were sent a few minutes ago.");
  await recordAttempt(key, true);
  const lines = await runLines(ctx.business.id, runId);
  const emps = new Map((await listEmployees(ctx.business.id)).map((e) => [e.id, e]));
  let sent = 0, skipped = 0, failed = 0;
  for (const l of lines) {
    const to = emps.get(l.employeeId)?.email ?? "";
    if (!EMAIL.test(to)) { skipped++; continue; }
    try {
      const pdf = await payslipsPdf(ctx.business, run!, [l]);
      await sendMail({
        to, replyTo: ctx.business.email || undefined, subject: `Your payslip for ${periodLabel(run!.period)}`,
        text: `Hello ${l.name},\n\nYour payslip for ${periodLabel(run!.period)} is attached. Net pay: NGN ${Number(l.net).toLocaleString("en-NG", { minimumFractionDigits: 2 })}.\n\nIt is confidential: please don't forward it. If anything looks wrong, reply to this email.\n\n${ctx.business.name}`,
        attachments: [{ filename: `payslip-${run!.period}.pdf`, content: Buffer.from(pdf), contentType: "application/pdf" }],
      });
      sent++;
    } catch (e) { failed++; console.error("payslip email failed", l.id, (e as Error).message); }
  }
  await audit({ action: "payroll.payslips_emailed", userId: ctx.user.id, businessId: ctx.business.id, target: runId, meta: { sent, skipped, failed } });
  back(path, failed && !sent ? "err" : "ok", [`${sent} payslip${sent === 1 ? "" : "s"} emailed.`, skipped ? `${skipped} without an email address were skipped.` : "", failed ? `${failed} could not be sent.` : ""].filter(Boolean).join(" "));
}
