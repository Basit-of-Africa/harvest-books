import Link from "next/link";
import { CalendarClock, Download, GraduationCap, Landmark, Users } from "lucide-react";
import { can, requireBusiness } from "@/lib/auth";
import { fmtDate, money, todayISO } from "@/lib/format";
import { itfEstimate, periodLabel } from "@/lib/payroll-math";
import { yearSummary } from "@/lib/payroll";
import { NoAccess } from "../NoAccess";

export const metadata = { title: "Annual PAYE and ITF" };

export default async function Annual({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  if (!can(ctx.role, "accountant")) return <NoAccess />;
  const sp = await searchParams;
  const now = Number(todayISO().slice(0, 4));
  const asked = Number(sp.year);
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= now ? asked : now - (todayISO().slice(5, 7) === "12" ? 0 : 1);
  const s = await yearSummary(ctx.business.id, year);
  const itf = itfEstimate(s.totalGross, s.maxStaff, s.turnover);
  const states = [...new Set(s.rows.map((r) => r.taxState || "Not set"))];
  const total = (k: "gross" | "pension" | "nhf" | "rentRelief" | "taxable" | "paye", st?: string) => s.rows.filter((r) => !st || (r.taxState || "Not set") === st).reduce((n, r) => n + r[k], 0);
  const missingTin = s.rows.filter((r) => !r.tin).length;

  return (
    <div className="wrap">
      <div className="head">
        <div className="titles"><h1>Annual PAYE and ITF, {year}</h1>
          <p className="lede">Totals from every approved payroll in {year}. Each state revenue service where your staff live needs an employer&apos;s annual return (Form H1) by 31 January {year + 1}. The Industrial Training Fund contribution is due by 1 April {year + 1}.</p></div>
        <form className="row" style={{ gap: 8, alignItems: "flex-end" }}>
          <label className="f" htmlFor="year" style={{ margin: 0 }}>Year<select id="year" name="year" defaultValue={year}>{Array.from({ length: 6 }, (_, i) => now - i).map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
          <button className="btn" type="submit">Show</button>
          <Link className="btn ghost" href="/payroll">Back to payroll</Link>
        </form>
      </div>

      <div className="figs">
        <div className="fig lead"><span className="ico" aria-hidden="true"><Landmark /></span><span className="k">PAYE deducted</span><span className="v">{money(total("paye"))}</span><span className="s">{s.months} month{s.months === 1 ? "" : "s"} of approved payroll</span></div>
        <div className="fig"><span className="ico" aria-hidden="true"><Users /></span><span className="k">Employees</span><span className="v">{s.rows.length}</span><span className="s">{states.length} state{states.length === 1 ? "" : "s"}{missingTin ? `, ${missingTin} without a TIN` : ""}</span></div>
        <div className="fig"><span className="ico" aria-hidden="true"><GraduationCap /></span><span className="k">ITF contribution</span><span className="v">{itf.liable ? money(itf.amount) : "Not due"}</span><span className="s">{itf.liable ? `1% of ${money(s.totalGross)} payroll` : itf.reason}</span></div>
        <div className="fig"><span className="ico gold" aria-hidden="true"><CalendarClock /></span><span className="k">Form H1 due</span><span className="v">{fmtDate(`${year + 1}-01-31`)}</span><span className="s">ITF by {fmtDate(`${year + 1}-04-01`)}</span></div>
      </div>

      {missingTin > 0 && <p className="note warn">{missingTin} employee{missingTin === 1 ? " has" : "s have"} no TIN saved. Add it on their employee page before filing: the state revenue service matches the return by TIN.</p>}

      {!s.rows.length ? (
        <section className="panel"><div className="empty"><b>No approved payroll in {year}</b><span>Once you approve monthly payrolls, the year&apos;s totals appear here.</span><Link className="btn primary" href="/payroll">Go to payroll</Link></div></section>
      ) : states.map((st) => (
        <section className="panel flush" key={st}>
          <div className="panel-h"><h2>{st}</h2>
            <a className="btn ghost" href={`/payroll/annual/export?year=${year}&state=${encodeURIComponent(st)}`}><Download />Form H1 CSV</a></div>
          <div className="scroll-x"><table className="data">
            <thead><tr><th scope="col">Employee</th><th scope="col">TIN</th><th scope="col">Months</th><th scope="col" className="num">Gross pay</th><th scope="col" className="num">Pension</th><th scope="col" className="num">NHF</th><th scope="col" className="num">Rent relief</th><th scope="col" className="num">Taxable income</th><th scope="col" className="num">PAYE</th></tr></thead>
            <tbody>
              {s.rows.filter((r) => (r.taxState || "Not set") === st).map((r) => (
                <tr key={r.employeeId}><td><Link href={`/payroll/employees/${r.employeeId}`}>{r.name}</Link>{r.staffId && <span className="muted"> · {r.staffId}</span>}</td>
                  <td>{r.tin ? `••••${r.tin.slice(-4)}` : <span className="chip"><span className="dot warn" />Missing</span>}</td>
                  <td>{r.months === 12 ? "All year" : r.first === r.last ? periodLabel(r.first) : `${periodLabel(r.first)} – ${periodLabel(r.last)}`}</td>
                  <td className="num">{money(r.gross)}</td><td className="num">{money(r.pension)}</td><td className="num">{money(r.nhf)}</td><td className="num">{money(r.rentRelief)}</td><td className="num">{money(r.taxable)}</td><td className="num">{money(r.paye)}</td></tr>
              ))}
              <tr className="total"><th scope="row" colSpan={3}>Total for {st}</th><td className="num">{money(total("gross", st))}</td><td className="num">{money(total("pension", st))}</td><td className="num">{money(total("nhf", st))}</td><td className="num">{money(total("rentRelief", st))}</td><td className="num">{money(total("taxable", st))}</td><td className="num">{money(total("paye", st))}</td></tr>
            </tbody>
          </table></div>
        </section>
      ))}

      <section className="panel">
        <div className="panel-h"><h2>Industrial Training Fund</h2></div>
        <p>{itf.liable ? <>You look liable ({itf.reason}). The contribution is 1% of total staff pay for {year}: <b>{money(itf.amount)}</b>, due by {fmtDate(`${year + 1}-04-01`)}. Pay it to the ITF and keep the receipt; employers who train staff can claim up to half back.</> : <>Based on your books you don&apos;t appear to be liable: {itf.reason}. Employers with 5 or more staff, or turnover of ₦50 million or more, pay 1% of their payroll each year.</>}</p>
        <p className="hint">Turnover from your books for {year}: {money(s.turnover)}. Staff counts only include people on approved payrolls here; count casual and day-rate workers too if they work for you regularly.</p>
      </section>
    </div>
  );
}
