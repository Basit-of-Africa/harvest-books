import { moduleCtx } from "@/lib/module-guard";
import { NextResponse } from "next/server";
import { can, requireBusiness } from "@/lib/auth";
import { csvCell } from "@/lib/csv";
import { yearSummary } from "@/lib/payroll";
import { audit } from "@/lib/security";

export async function GET(req: Request) {
  const ctx = await moduleCtx("payroll");
  if (!ctx) return new Response("Not found", { status: 404 });
  if (!can(ctx.role, "accountant")) return new NextResponse("Not found", { status: 404 });
  const url = new URL(req.url);
  const year = Number(url.searchParams.get("year")), state = (url.searchParams.get("state") ?? "").slice(0, 60);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return new NextResponse("Not found", { status: 404 });
  const s = await yearSummary(ctx.business.id, year);
  const rows = s.rows.filter((r) => !state || (r.taxState || "Not set") === state);
  const head = ["Employer", "Employer TIN", "Year", "State", "Staff ID", "Employee name", "Employee TIN", "First month", "Last month", "Months", "Gross emoluments", "Pension (employee)", "NHF", "Rent relief", "Taxable income", "PAYE deducted"];
  const body = rows.map((r) => [ctx.business.name, ctx.business.tin, year, r.taxState || "Not set", r.staffId, r.name, r.tin, r.first, r.last, r.months, r.gross, r.pension, r.nhf, r.rentRelief, r.taxable, r.paye]);
  await audit({ action: "payroll.schedule_exported", userId: ctx.user.id, businessId: ctx.business.id, target: String(year), meta: { kind: "form-h1", state, rows: rows.length } });
  const csv = [head.map(csvCell).join(","), ...body.map((r) => r.map(csvCell).join(","))].join("\n");
  const name = `form-h1-${year}${state ? "-" + state.toLowerCase().replace(/[^a-z0-9]+/g, "-") : ""}.csv`;
  return new NextResponse("\uFEFF" + csv, { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store", "content-disposition": `attachment; filename="${name}"` } });
}
