import { moduleCtx } from "@/lib/module-guard";
import { requireBusiness } from "@/lib/auth";
import { csvCell } from "@/lib/csv";
import { reportToRows } from "@/lib/report-math";
import { isReportId, runReport } from "@/lib/reports";
import { readParams } from "@/lib/report-params";
import { audit } from "@/lib/security";

export async function GET(req: Request, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  if (!isReportId(report)) return new Response("Not found", { status: 404 });
  const ctx = await moduleCtx("reports");
  if (!ctx) return new Response("Not found", { status: 404 });
  const p = readParams(Object.fromEntries(new URL(req.url).searchParams), ctx.business.fyStartMonth);
  const rep = await runReport(ctx.business.id, report, p, ctx.business.fyStartMonth);
  const body = [[ctx.business.name], ...reportToRows(rep)].map((r) => r.map(csvCell).join(",")).join("\r\n");
  await audit({ action: "data.export_report", userId: ctx.user.id, businessId: ctx.business.id, target: report, meta: { from: p.from, to: p.to } });
  return new Response("\uFEFF" + body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${report}-${p.to}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
