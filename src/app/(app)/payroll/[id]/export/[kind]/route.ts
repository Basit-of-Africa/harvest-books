import { moduleCtx } from "@/lib/module-guard";
import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, requireBusiness } from "@/lib/auth";
import { csvCell } from "@/lib/csv";
import { r2, toNum } from "@/lib/format";
import { getRun, readSensitive, runLines } from "@/lib/payroll";
import { audit } from "@/lib/security";

const KINDS = ["summary", "paye", "pension", "nhf", "bank"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; kind: string }> }) {
  const ctx = await moduleCtx("payroll");
  if (!ctx) return new Response("Not found", { status: 404 });
  if (!can(ctx.role, "accountant")) return new NextResponse("Not found", { status: 404 });
  const { id, kind } = await params;
  if (!(KINDS as readonly string[]).includes(kind)) return new NextResponse("Not found", { status: 404 });
  const run = await getRun(ctx.business.id, id);
  if (!run || run.status !== "approved") return new NextResponse("Not found", { status: 404 });
  const lines = await runLines(ctx.business.id, run.id);
  const emps = lines.length ? await db.select().from(schema.employees).where(and(eq(schema.employees.businessId, ctx.business.id), inArray(schema.employees.id, lines.map((l) => l.employeeId)))) : [];
  const sec = new Map(emps.map((e) => [e.id, readSensitive(e)]));
  const n = (v: unknown) => r2(toNum(v));
  let head: string[] = [], rows: unknown[][] = [];
  switch (kind) {
    case "summary":
      head = ["Staff ID", "Name", "State", "Basic", "Housing", "Transport", "Other allowances", "One-off pay", "Gross", "Pension (employee)", "Pension (employer)", "NHF", "Rent relief (annual)", "Chargeable income (annual)", "PAYE", "Other deductions", "Net pay", "NSITF", "Employer cost"];
      rows = lines.map((l) => [l.staffId, l.name, l.taxState, n(l.basic), n(l.housing), n(l.transport), n(l.otherAllowances), n(l.oneOff), n(l.gross), n(l.pensionEmployee), n(l.pensionEmployer), n(l.nhf), n(l.rentRelief), n(l.chargeable), n(l.paye), n(l.otherDeductions), n(l.net), n(l.nsitf), n(l.employerCost)]);
      break;
    case "paye": // grouped by state: each state's revenue service gets its own rows
      head = ["State", "Staff ID", "Name", "TIN", "Gross pay", "Pension", "NHF", "Chargeable income (annual)", "PAYE"];
      rows = [...lines].sort((a, b) => a.taxState.localeCompare(b.taxState) || a.name.localeCompare(b.name)).map((l) => [l.taxState || "Not set", l.staffId, l.name, sec.get(l.employeeId)?.tin ?? "", n(l.gross), n(l.pensionEmployee), n(l.nhf), n(l.chargeable), n(l.paye)]);
      break;
    case "pension":
      head = ["PFA", "RSA PIN", "Staff ID", "Name", "Pensionable pay", "Employee contribution", "Employer contribution", "Total"];
      rows = lines.filter((l) => l.pensionOn).sort((a, b) => (sec.get(a.employeeId)?.pfa ?? "").localeCompare(sec.get(b.employeeId)?.pfa ?? "")).map((l) => [sec.get(l.employeeId)?.pfa ?? "", sec.get(l.employeeId)?.rsaPin ?? "", l.staffId, l.name, n(toNum(l.basic) + toNum(l.housing) + toNum(l.transport)), n(l.pensionEmployee), n(l.pensionEmployer), n(toNum(l.pensionEmployee) + toNum(l.pensionEmployer))]);
      break;
    case "nhf":
      head = ["NHF number", "Staff ID", "Name", "Basic salary", "Contribution"];
      rows = lines.filter((l) => l.nhfOn && toNum(l.nhf) > 0).map((l) => [sec.get(l.employeeId)?.nhfNumber ?? "", l.staffId, l.name, n(l.basic), n(l.nhf)]);
      break;
    case "bank":
      head = ["Name", "Bank", "Account number", "Account name", "Amount", "Narration"];
      rows = lines.filter((l) => toNum(l.net) > 0).map((l) => { const s = sec.get(l.employeeId) ?? {}; return [l.name, s.bankName ?? "", s.accountNumber ?? "", s.accountName ?? "", n(l.net), `Salary ${run.period}`]; });
      break;
  }
  await audit({ action: "payroll.schedule_exported", userId: ctx.user.id, businessId: ctx.business.id, target: run.id, meta: { kind, rows: rows.length } });
  const csv = [head.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n");
  return new NextResponse("\uFEFF" + csv, { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store", "content-disposition": `attachment; filename="${kind}-${run.period}.csv"` } });
}
