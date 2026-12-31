import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { requireBusiness } from "@/lib/auth";
import { fmtDate, money } from "@/lib/format";
import { isReportId, REPORTS, runReport } from "@/lib/reports";
import { presets, readParams } from "@/lib/report-params";
import { PrintButton } from "@/components/PrintButton";

export async function generateMetadata({ params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  return { title: isReportId(report) ? REPORTS[report].title : "Report" };
}

const cell = (v: number | null | undefined, pct: boolean) => (v === null || v === undefined ? "" : pct ? `${v}%` : money(v));

export default async function ReportPage({ params, searchParams }: { params: Promise<{ report: string }>; searchParams: Promise<Record<string, string>> }) {
  const { report } = await params;
  if (!isReportId(report)) notFound();
  const ctx = await requireBusiness();
  const fy = ctx.business.fyStartMonth;
  const p = readParams(await searchParams, fy);
  const rep = await runReport(ctx.business.id, report, p, fy);
  const isPeriod = report === "profit-and-loss";
  const qs = new URLSearchParams(isPeriod ? { from: p.from, to: p.to, compare: p.compare } : { to: p.to }).toString();
  const width = rep.columns.length + 1;

  return (
    <div className="wrap report">
      <div className="head">
        <div className="titles">
          <Link href="/reports" className="small back no-print"><ArrowLeft size={14} />All reports</Link>
          <h1>{rep.title}</h1>
          <p className="lede">{ctx.business.name}{ctx.business.tin ? ` · TIN ${ctx.business.tin}` : ""} · {rep.subtitle}</p>
        </div>
        <div className="row no-print">
          <PrintButton />
          <a className="btn" href={`/reports/${report}/export?${qs}`} download><Download />CSV</a>
        </div>
      </div>

      <form className="period no-print" method="get">
        {isPeriod ? <>
          <label className="row small muted" htmlFor="from">From <input id="from" name="from" type="date" defaultValue={p.from} /></label>
          <label className="row small muted" htmlFor="to">to <input id="to" name="to" type="date" defaultValue={p.to} /></label>
          <label className="row small muted" htmlFor="compare">Compare with
            <select id="compare" name="compare" defaultValue={p.compare} style={{ width: "auto" }}>
              <option value="none">Nothing</option><option value="previous">Previous period</option><option value="year">Same period last year</option>
            </select></label>
        </> : <label className="row small muted" htmlFor="to">At <input id="to" name="to" type="date" defaultValue={p.to} /></label>}
        <button type="submit">Apply</button>
      </form>
      {isPeriod && (
        <nav className="seg no-print" aria-label="Quick periods">
          {presets(undefined, fy).map((pr) => (
            <Link key={pr.id} href={`?from=${pr.from}&to=${pr.to}&compare=${p.compare}`} aria-current={pr.from === p.from && pr.to === p.to ? "true" : undefined}>{pr.label}</Link>
          ))}
        </nav>
      )}

      <section className="panel flush">
        {rep.check && <div className="report-check"><span className={`chip dot ${rep.check.ok ? "ok" : "bad"}`}>{rep.check.label}</span></div>}
        <div className="tbl"><table className="statement">
          <thead><tr><th>{isPeriod || report === "balance-sheet" ? "Account" : report === "aged-receivables" ? "Customer" : "Supplier"}</th>{rep.columns.map((c) => <th key={c} className="r">{c}</th>)}</tr></thead>
          <tbody>
            {rep.rows.map((r, i) => r.kind === "heading" ? (
              <tr key={i} className="st-heading"><th colSpan={width} scope="colgroup">{r.label}</th></tr>
            ) : (
              <tr key={i} className={`st-${r.kind}`}>
                <td>{r.kind === "line" && r.code && <span className="code">{r.code}</span>}{r.label}{r.extra && <span className="hint"> {r.extra === "%" ? "" : r.extra}</span>}</td>
                {r.values.map((v, j) => {
                  const pct = r.extra === "%";
                  const change = isPeriod && rep.columns[j] === "Change";
                  return <td key={j} className={`r${(v ?? 0) < 0 ? " neg" : ""}${change ? " muted" : ""}`}>{change && v && v > 0 ? "+" : ""}{cell(v, pct)}</td>;
                })}
              </tr>
            ))}
            {rep.rows.length === 0 && <tr><td colSpan={width} className="muted">Nothing to show for this date.</td></tr>}
          </tbody>
        </table></div>
      </section>
      {rep.notes && <ul className="report-notes">{rep.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <p className="hint print-only">Prepared with FarmTrace on {fmtDate(new Date())}. Unaudited management accounts.</p>
    </div>
  );
}
