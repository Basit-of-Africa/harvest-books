import { moduleCtx } from "@/lib/module-guard";
import { NextResponse } from "next/server";
import { requireBusiness } from "@/lib/auth";
import { csvCell } from "@/lib/csv";
import { isMonth } from "@/lib/tax-math";
import { vatMonth, whtMonth } from "@/lib/tax";
import { audit } from "@/lib/security";

export async function GET(_req: Request, { params }: { params: Promise<{ period: string; kind: string }> }) {
  const ctx = await moduleCtx("tax");
  if (!ctx) return new Response("Not found", { status: 404 });
  const { period, kind } = await params;
  if (!isMonth(period) || (kind !== "vat" && kind !== "wht")) return new NextResponse("Not found", { status: 404 });
  let head: string[], rows: unknown[][];
  if (kind === "vat") {
    const v = await vatMonth(ctx.business.id, period);
    head = ["Date", "Entry", "Source", "Output VAT", "Input VAT"];
    rows = v.lines.map((l) => [l.date, l.memo, l.sourceType, l.output, l.input]);
    const s = v.filed ?? null;
    rows.push([], ["Total output VAT", "", "", v.live.output, ""], ["Total input VAT", "", "", "", v.live.input],
      ["Credit brought forward", "", "", "", s ? s.creditBroughtForward : v.live.creditBroughtForward],
      ["VAT payable", "", "", s ? s.payable : v.live.payable, ""], ["Credit carried forward", "", "", "", s ? s.creditCarriedForward : v.live.creditCarriedForward]);
  } else {
    const w = await whtMonth(ctx.business.id, period);
    head = ["Type", "Date", "Name", "For", "Amount before VAT", "Rate %", "WHT"];
    rows = [...w.deducted.map((r) => ["Deducted from supplier", r.date, r.party, r.what, r.base, r.rate, r.wht]), ...w.suffered.map((r) => ["Deducted by customer", r.date, r.party, r.what, r.base, r.rate, r.wht])];
  }
  await audit({ action: "tax.exported", userId: ctx.user.id, businessId: ctx.business.id, target: period, meta: { kind } });
  const csv = [head.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n");
  return new NextResponse("\uFEFF" + csv, { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store", "content-disposition": `attachment; filename="${kind}-${period}.csv"` } });
}
