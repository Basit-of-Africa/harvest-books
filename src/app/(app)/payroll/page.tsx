import Link from "next/link";
import { Banknote, CalendarClock, Landmark, Users } from "lucide-react";
import { can, requireBusiness } from "@/lib/auth";
import { fmtDate, money, todayISO } from "@/lib/format";
import { lastDayOf, payeDueDate, periodLabel } from "@/lib/payroll-math";
import { activeIn, listEmployees, payrollSettings, REMIT, runSummaries } from "@/lib/payroll";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { savePayrollSettings, startRun } from "./actions";
import { NoAccess } from "./NoAccess";

export const metadata = { title: "Staff payroll" };

export default async function Payroll({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  if (!can(ctx.role, "accountant")) return <NoAccess />;
  const sp = await searchParams;
  const b = ctx.business;
  const owner = can(ctx.role, "owner");
  const [staff, runs] = await Promise.all([listEmployees(b.id), runSummaries(b.id)]);
  const s = payrollSettings(b);
  const thisMonth = todayISO().slice(0, 7);
  const active = staff.filter((e) => activeIn(e, thisMonth));
  const next = runs.some((r) => r.period === thisMonth) ? (() => { const d = new Date(thisMonth + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 7); })() : thisMonth;
  const owing = runs.filter((r) => r.status === "approved").flatMap((r) => r.owing.map((k) => ({ run: r, kind: k, amount: REMIT[k].amount(r.totals) })));
  const latest = runs.find((r) => r.status === "approved");

  return (
    <div className="wrap">
      <div className="head">
        <div className="titles"><h1>Staff payroll</h1>
          <p className="lede">Monthly salaries with PAYE, pension, NHF and NSITF worked out under the Nigeria Tax Act 2025 and the Pension Reform Act. Approving a payroll posts it to your books; payslips and remittance schedules are ready to download. For day-rate casual workers, keep using the <Link href="/books/payroll">day-rate wages book</Link>.</p></div>
        <span className="row" style={{ gap: 8 }}><Link className="btn ghost" href="/payroll/annual"><CalendarClock />Annual PAYE and ITF</Link><Link className="btn" href="/payroll/employees"><Users />Employees</Link></span>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      <div className="figs">
        <div className="fig lead"><span className="ico" aria-hidden="true"><Users /></span><span className="k">Staff on payroll</span><span className="v">{active.length}</span><span className="s">{staff.length - active.length ? `${staff.length - active.length} not active this month` : "This month"}</span></div>
        <div className="fig"><span className="ico" aria-hidden="true"><Banknote /></span><span className="k">Last gross pay</span><span className="v">{latest ? money(latest.totals.gross) : "—"}</span><span className="s">{latest ? periodLabel(latest.period) : "No approved payroll yet"}</span></div>
        <div className="fig"><span className="ico" aria-hidden="true"><Landmark /></span><span className="k">Employer cost</span><span className="v">{latest ? money(latest.totals.employerCost) : "—"}</span><span className="s">{latest ? "Pay plus employer pension and NSITF" : "—"}</span></div>
        <div className="fig"><span className="ico gold" aria-hidden="true"><CalendarClock /></span><span className="k">Still to pay</span><span className="v">{money(owing.reduce((n, o) => n + o.amount, 0))}</span><span className="s">{owing.length ? `${owing.length} payment${owing.length === 1 ? "" : "s"} across ${new Set(owing.map((o) => o.run.id)).size} month${new Set(owing.map((o) => o.run.id)).size === 1 ? "" : "s"}` : "Everything approved is paid"}</span></div>
      </div>

      <section className="panel">
        <div className="panel-h"><h2>Run payroll</h2></div>
        {!active.length && !staff.length ? (
          <div className="empty"><b>Add your staff first</b><span>Enter each employee&apos;s salary, allowances and pension details once; every month&apos;s payroll is worked out from them.</span><Link className="btn primary" href="/payroll/employees/new">Add an employee</Link></div>
        ) : (
          <form action={startRun} className="row" style={{ alignItems: "flex-end", gap: 12 }}>
            <label className="f" htmlFor="period" style={{ flex: "1 1 180px" }}>Month<input id="period" name="period" type="month" defaultValue={next} required /></label>
            <label className="f" htmlFor="payDate" style={{ flex: "1 1 180px" }}>Pay date<input id="payDate" name="payDate" type="date" defaultValue={lastDayOf(next)} required /><span className="hint">PAYE for it is due by {fmtDate(payeDueDate(lastDayOf(next)))}</span></label>
            <SubmitButton pendingLabel="Working it out…">Start payroll</SubmitButton>
          </form>
        )}
      </section>

      {owing.length > 0 && (
        <section className="panel">
          <div className="panel-h"><h2>Still to pay</h2><span className="hint">Record each payment on its payroll once it is made</span></div>
          <ul className="attempts">{owing.map((o) => (
            <li key={`${o.run.id}-${o.kind}`}>
              <div><Link href={`/payroll/${o.run.id}#payments`}><b>{REMIT[o.kind].label}</b> · {periodLabel(o.run.period)}</Link><span className="hint">To {REMIT[o.kind].to}</span></div>
              <div className="r"><b>{money(o.amount)}</b></div>
            </li>))}</ul>
        </section>
      )}

      <section className="panel flush">
        <div className="panel-h" style={{ padding: "18px 22px 0" }}><h2>Payrolls</h2></div>
        {!runs.length ? <div className="empty"><b>No payrolls yet</b><span>Start one above. You can check and adjust every line before anything is posted.</span></div> : (<>
          <div className="tbl desk-only"><table className="data">
            <caption className="sr-only">Payrolls by month</caption>
            <thead><tr><th>Month</th><th>Status</th><th className="r">Staff</th><th className="r">Gross</th><th className="r">PAYE</th><th className="r">Pension</th><th className="r">Net pay</th></tr></thead>
            <tbody>{runs.map((r) => (
              <tr key={r.id}>
                <td><Link className="rowlink" href={`/payroll/${r.id}`}>{periodLabel(r.period)}</Link><div className="hint">Paid {fmtDate(r.payDate)}</div></td>
                <td>{r.status === "draft" ? <span className="chip dot warn">Draft</span> : r.owing.length ? <span className="chip dot stamp">Approved · {r.owing.length} to pay</span> : <span className="chip dot ok">Paid</span>}</td>
                <td className="r">{r.staff}</td><td className="r">{money(r.totals.gross)}</td><td className="r">{money(r.totals.paye)}</td>
                <td className="r">{money(r.totals.pensionEmployee + r.totals.pensionEmployer)}</td><td className="r"><b>{money(r.totals.net)}</b></td>
              </tr>))}</tbody>
          </table></div>
          <ul className="cardlist rows mob-only" aria-label="Payrolls">{runs.map((r) => (
            <li key={r.id}>
              <div className="cl-top"><Link className="rowlink" href={`/payroll/${r.id}`}>{periodLabel(r.period)}</Link><span className="amt">{money(r.totals.net)}</span></div>
              <dl className="cl-dl">
                <div><dt>Status</dt><dd>{r.status === "draft" ? "Draft" : r.owing.length ? `${r.owing.length} to pay` : "Paid"}</dd></div>
                <div><dt>Staff</dt><dd>{r.staff}</dd></div>
                <div><dt>Gross</dt><dd>{money(r.totals.gross)}</dd></div>
                <div><dt>PAYE</dt><dd>{money(r.totals.paye)}</dd></div>
              </dl>
            </li>))}</ul>
        </>)}
      </section>

      <section className="panel" id="rates">
        <div className="panel-h"><h2>Rates</h2><span className="hint">PAYE bands and rent relief follow the Nigeria Tax Act 2025 and can&apos;t be changed here</span></div>
        <form action={savePayrollSettings} className="grid">
          <div className="grid g3">
            <label className="f" htmlFor="pensionEmployee">Employee pension (%)<input id="pensionEmployee" name="pensionEmployee" inputMode="decimal" defaultValue={s.pensionEmployee} disabled={!owner} /><span className="hint">At least 8%, of basic + housing + transport</span></label>
            <label className="f" htmlFor="pensionEmployer">Employer pension (%)<input id="pensionEmployer" name="pensionEmployer" inputMode="decimal" defaultValue={s.pensionEmployer} disabled={!owner} /><span className="hint">At least 10%</span></label>
            <label className="f" htmlFor="nhfRate">NHF (% of basic)<input id="nhfRate" name="nhfRate" inputMode="decimal" defaultValue={s.nhfRate} disabled={!owner} /><span className="hint">2.5% under the NHF Act</span></label>
            <label className="f" htmlFor="nsitfRate">NSITF (% of payroll)<input id="nsitfRate" name="nsitfRate" inputMode="decimal" defaultValue={s.nsitfRate} disabled={!owner} /><span className="hint">1%, paid by the employer</span></label>
            <label className="f" htmlFor="minimumWage">National minimum wage (₦ a month)<input id="minimumWage" name="minimumWage" inputMode="decimal" defaultValue={s.minimumWage} disabled={!owner} /><span className="hint">Staff earning this or less pay no PAYE</span></label>
            <label className="check" htmlFor="nsitf" style={{ alignSelf: "center" }}><input id="nsitf" name="nsitf" type="checkbox" defaultChecked={s.nsitf} disabled={!owner} />Pay NSITF (Employee&apos;s Compensation Act)</label>
          </div>
          {owner ? <div className="row end"><SubmitButton pendingLabel="Saving…">Save rates</SubmitButton></div> : <p className="hint" style={{ margin: 0 }}>Only the owner can change rates.</p>}
        </form>
      </section>
    </div>
  );
}
