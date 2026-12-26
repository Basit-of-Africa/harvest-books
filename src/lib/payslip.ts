import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { and, eq, inArray, lte, like } from "drizzle-orm";
import { db, schema } from "@/db";
import { fmtDate, r2, toNum } from "./format";
import { periodLabel } from "./payroll-math";
import { masked, readSensitive, type Line, type Run } from "./payroll";

type Business = typeof schema.businesses.$inferSelect;

const ngn = (n: number) => "NGN " + toNum(n).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ascii = (s: string) => String(s ?? "").replace(/₦/g, "NGN ").replace(/[‘’]/g, "'").replace(/[–—−]/g, "-").replace(/[^\x20-\x7E]/g, "");
function hex(c: string) { const m = /^#?([0-9a-f]{6})$/i.exec(c) ?? ["", "1D5A3E"]; const n = parseInt(m[1], 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); }

/** Year-to-date totals per employee from approved payrolls in the same calendar year, up to and including this one. */
async function yearToDate(b: Business, run: Run, employeeIds: string[]) {
  if (!employeeIds.length) return new Map<string, { gross: number; paye: number; pension: number; net: number }>();
  const year = run.period.slice(0, 4);
  const runs = await db.select({ id: schema.payrollRuns.id }).from(schema.payrollRuns).where(and(eq(schema.payrollRuns.businessId, b.id), eq(schema.payrollRuns.status, "approved"), like(schema.payrollRuns.period, `${year}-%`), lte(schema.payrollRuns.period, run.period)));
  const ids = [...new Set([...runs.map((r) => r.id), run.id])];
  const lines = await db.select().from(schema.payrollLines).where(and(inArray(schema.payrollLines.runId, ids), inArray(schema.payrollLines.employeeId, employeeIds)));
  const out = new Map<string, { gross: number; paye: number; pension: number; net: number }>();
  for (const l of lines) {
    const c = out.get(l.employeeId) ?? { gross: 0, paye: 0, pension: 0, net: 0 };
    out.set(l.employeeId, { gross: r2(c.gross + toNum(l.gross)), paye: r2(c.paye + toNum(l.paye)), pension: r2(c.pension + toNum(l.pensionEmployee)), net: r2(c.net + toNum(l.net)) });
  }
  return out;
}

export async function payslipsPdf(b: Business, run: Run, lines: Line[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Payslips ${periodLabel(run.period)}`); doc.setAuthor(b.name);
  const reg = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.12, 0.11), muted = rgb(0.38, 0.41, 0.39), rule = rgb(0.85, 0.87, 0.86), brand = hex(b.brandColor);
  const emps = await db.select().from(schema.employees).where(and(eq(schema.employees.businessId, b.id), inArray(schema.employees.id, lines.map((l) => l.employeeId))));
  const empById = new Map(emps.map((e) => [e.id, e]));
  const ytd = await yearToDate(b, run, lines.map((l) => l.employeeId));
  const W = 595.28, H = 841.89, M = 48;
  const text = (p: PDFPage, s: string, x: number, y: number, o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; right?: boolean } = {}) => {
    const size = o.size ?? 9.5, font = o.font ?? reg, t = ascii(s);
    p.drawText(t, { x: o.right ? x - font.widthOfTextAtSize(t, size) : x, y, size, font, color: o.color ?? ink });
  };

  for (const l of lines) {
    const p = doc.addPage([W, H]);
    const e = empById.get(l.employeeId);
    const sec = e ? readSensitive(e) : {};
    p.drawRectangle({ x: 0, y: H - 8, width: W, height: 8, color: brand });
    let y = H - M - 6;
    text(p, b.name, M, y, { size: 15, font: bold, color: brand });
    text(p, "PAYSLIP", W - M, y, { size: 18, font: bold, right: true });
    y -= 15;
    text(p, [b.street, b.city, b.state].filter(Boolean).join(", "), M, y, { color: muted });
    text(p, periodLabel(run.period), W - M, y, { right: true, color: muted });
    y -= 12;
    if (b.tin) text(p, `Employer TIN ${b.tin}`, M, y, { color: muted });
    text(p, `Paid ${fmtDate(run.payDate)}`, W - M, y, { right: true, color: muted });

    y -= 30;
    const col = (label: string, value: string, x: number, yy: number) => { text(p, label.toUpperCase(), x, yy, { size: 7, font: bold, color: muted }); text(p, value || "-", x, yy - 12, { size: 9.5 }); };
    col("Employee", l.name, M, y); col("Staff ID", l.staffId, M + 190, y); col("Job title", e?.jobTitle ?? "", M + 330, y);
    y -= 32;
    col("Tax ID (TIN)", sec.tin ?? "", M, y); col("State of residence", l.taxState, M + 190, y); col("Pension", sec.rsaPin ? `${sec.pfa ? sec.pfa + " · " : ""}${sec.rsaPin}` : l.pensionOn ? "RSA PIN not on file" : "Not enrolled", M + 330, y);
    y -= 32;
    col("Paid to", sec.accountNumber ? `${sec.bankName ?? "Bank"} ${masked(sec.accountNumber)}` : "", M, y); col("NHF number", sec.nhfNumber ?? "", M + 190, y);

    // two columns: earnings and deductions
    y -= 34;
    const half = (W - M * 2 - 24) / 2, xR = M + half + 24;
    const table = (x: number, title: string, rows: [string, number][], totalLabel: string) => {
      let yy = y;
      text(p, title.toUpperCase(), x, yy, { size: 7.5, font: bold, color: muted });
      yy -= 6; p.drawLine({ start: { x, y: yy }, end: { x: x + half, y: yy }, thickness: 1, color: ink }); yy -= 14;
      let total = 0;
      for (const [k, v] of rows) { if (!v) continue; text(p, k, x, yy); text(p, ngn(v), x + half, yy, { right: true }); total += v; yy -= 15; }
      p.drawLine({ start: { x, y: yy + 9 }, end: { x: x + half, y: yy + 9 }, thickness: 0.6, color: rule }); yy -= 4;
      text(p, totalLabel, x, yy, { font: bold }); text(p, ngn(r2(total)), x + half, yy, { right: true, font: bold });
      return yy;
    };
    const y1 = table(M, "Earnings", [["Basic salary", toNum(l.basic)], ["Housing allowance", toNum(l.housing)], ["Transport allowance", toNum(l.transport)], ["Other allowances", toNum(l.otherAllowances)], [l.oneOffNote || "One-off pay", toNum(l.oneOff)]], "Gross pay");
    const y2 = table(xR, "Deductions", [["PAYE (income tax)", toNum(l.paye)], ["Pension (employee)", toNum(l.pensionEmployee)], ["National Housing Fund", toNum(l.nhf)], [l.deductionNote || "Other deductions", toNum(l.otherDeductions)]], "Total deductions");
    y = Math.min(y1, y2) - 30;

    p.drawRectangle({ x: M, y: y - 14, width: W - M * 2, height: 40, color: rgb(0.94, 0.97, 0.95) });
    text(p, "NET PAY", M + 14, y + 4, { size: 9, font: bold, color: muted });
    text(p, ngn(toNum(l.net)), W - M - 14, y, { size: 18, font: bold, color: brand, right: true });
    y -= 44;

    text(p, "EMPLOYER CONTRIBUTIONS (NOT DEDUCTED FROM YOUR PAY)", M, y, { size: 7.5, font: bold, color: muted }); y -= 15;
    text(p, "Pension (employer)", M, y); text(p, ngn(toNum(l.pensionEmployer)), M + half, y, { right: true }); y -= 15;
    if (toNum(l.nsitf)) { text(p, "NSITF (employee compensation)", M, y); text(p, ngn(toNum(l.nsitf)), M + half, y, { right: true }); y -= 15; }

    const t = ytd.get(l.employeeId);
    if (t) {
      y -= 12; text(p, `YEAR TO DATE (${run.period.slice(0, 4)})`, M, y, { size: 7.5, font: bold, color: muted }); y -= 15;
      [["Gross pay", t.gross], ["PAYE", t.paye], ["Pension (employee)", t.pension], ["Net pay", t.net]].forEach(([k, v], i) => {
        const x = M + (i % 4) * ((W - M * 2) / 4);
        text(p, String(k), x, y, { size: 8, color: muted }); text(p, ngn(Number(v)), x, y - 12, { font: bold });
      });
      y -= 30;
    }

    y -= 10;
    const how = l.exempt ? "You earn the national minimum wage or less, so no PAYE is due."
      : `PAYE is worked out under the Nigeria Tax Act 2025 on chargeable income of ${ngn(toNum(l.chargeable))} a year, after pension, NHF${toNum(l.rentRelief) ? `, rent relief of ${ngn(toNum(l.rentRelief))}` : ""}${toNum(l.annualReliefs) ? " and other reliefs" : ""}.`;
    text(p, how, M, y, { size: 8, color: muted });
    text(p, "Confidential. Generated by FarmTrace.", M, M - 8, { size: 7.5, color: muted });
  }
  return doc.save();
}
