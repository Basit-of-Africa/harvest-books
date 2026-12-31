import { moduleCtx } from "@/lib/module-guard";
import { NextResponse } from "next/server";
import { can, requireBusiness } from "@/lib/auth";
import { getRun, runLines } from "@/lib/payroll";
import { payslipsPdf } from "@/lib/payslip";
import { audit } from "@/lib/security";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await moduleCtx("payroll");
  if (!ctx) return new Response("Not found", { status: 404 });
  if (!can(ctx.role, "accountant")) return new NextResponse("Not found", { status: 404 });
  const { id } = await params;
  const run = await getRun(ctx.business.id, id);
  if (!run || run.status !== "approved") return new NextResponse("Not found", { status: 404 });
  const only = new URL(req.url).searchParams.get("line");
  const lines = (await runLines(ctx.business.id, run.id)).filter((l) => !only || l.id === only);
  if (!lines.length) return new NextResponse("Not found", { status: 404 });
  const pdf = await payslipsPdf(ctx.business, run, lines);
  await audit({ action: "payroll.payslips_downloaded", userId: ctx.user.id, businessId: ctx.business.id, target: run.id, meta: { count: lines.length } });
  const name = only ? `payslip-${run.period}-${lines[0].name.replace(/[^A-Za-z0-9]+/g, "-")}` : `payslips-${run.period}`;
  return new NextResponse(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "cache-control": "private, no-store", "content-disposition": `attachment; filename="${name}.pdf"` } });
}
