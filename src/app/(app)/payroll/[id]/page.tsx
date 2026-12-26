import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, FileSpreadsheet, Mail } from "lucide-react";
import { can, requireBusiness } from "@/lib/auth";
import { fmtDate, money, toNum } from "@/lib/format";
import { mailConfigured } from "@/lib/mail";
import { payeDueDate, pensionDueDate, periodLabel, runTotals } from "@/lib/payroll-math";
import { getRun, listEmployees, readSensitive, REMIT, REMIT_KINDS, runLines, runPayments, type Line, type RemitKind } from "@/lib/payroll";
import { db } from "@/db";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { emailPayslips, removeRun, runAction } from "../actions";
import { NoAccess } from "../NoAccess";

export const metadata = { title: "Payroll" };

const DUE: Partial<Record<RemitKind, (payDate: string) => string>> = { paye: payeDueDate, pension: pensionDueDate };

export default async function RunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  if (!can(ctx.role, "accountant")) return <NoAccess />;
  const { id } = await params;
  const sp = await searchParams;
  const run = await getRun(ctx.business.id, id);
  if (!run) notFound();
  const [lines, pays, staff] = await Promise.all([runLines(ctx.business.id, run.id), runPayments(db, ctx.business.id, run.id), listEmployees(ctx.business.id)]);
  // Records the remittance schedules need. Missing ones don't block approval, but the authorities will ask for them.
  const byId = new Map(staff.map((e) => [e.id, e]));
  const gaps = lines.map((l) => {
    const e = byId.get(l.employeeId); const s = e ? readSensitive(e) : {};
    const miss = [!l.taxState && "state of residence", toNum(l.paye) > 0 && !s.tin && "TIN", l.pensionOn && !s.rsaPin && "RSA PIN", l.pensionOn && !s.pfa && "pension administrator", toNum(l.nhf) > 0 && !s.nhfNumber && "NHF number", !s.accountNumber && "bank account"].filter(Boolean) as string[];
    return { l, miss };
  }).filter((g) => g.miss.length);
  const t = runTotals(lines);
  const draft = run.status === "draft";
  const label = periodLabel(run.period);
  const H = () => <input type="hidden" name="runId" value={run.id} />;
  const kinds = (["net", ...REMIT_KINDS] as RemitKind[]).filter((k) => REMIT[k].amount(t) > 0);
  const owing = kinds.filter((k) => !pays.some((p) => p.kind === k));

  const Adjust = ({ l }: { l: Line }) => draft ? (
    <details className="adjust"><summary>Adjust</summary>
      <form action={runAction} className="grid" style={{ gap: 10, marginTop: 10 }}><H /><input type="hidden" name="op" value="line" /><input type="hidden" name="lineId" value={l.id} />
        <div className="grid g2">
          <label className="f" htmlFor={`o-${l.id}`}>One-off pay (₦)<input id={`o-${l.id}`} name="oneOff" inputMode="decimal" defaultValue={l.oneOff || ""} placeholder="0" /></label>
          <label className="f" htmlFor={`on-${l.id}`}>For<input id={`on-${l.id}`} name="oneOffNote" defaultValue={l.oneOffNote} placeholder="Bonus, overtime, arrears" maxLength={80} /></label>
          <label className="f" htmlFor={`d-${l.id}`}>Deduction after tax (₦)<input id={`d-${l.id}`} name="otherDeductions" inputMode="decimal" defaultValue={l.otherDeductions || ""} placeholder="0" /></label>
          <label className="f" htmlFor={`dn-${l.id}`}>For<input id={`dn-${l.id}`} name="deductionNote" defaultValue={l.deductionNote} placeholder="Salary advance, loan" maxLength={80} /></label>
        </div>
        <div className="row end"><SubmitButton className="" pendingLabel="Saving…">Save line</SubmitButton></div>
      </form>
      <form action={runAction} className="row end" style={{ marginTop: 6 }}><H /><input type="hidden" name="op" value="remove" /><input type="hidden" name="lineId" value={l.id} /><ConfirmButton confirmLabel="Confirm remove">Leave out this month</ConfirmButton></form>
    </details>
  ) : <a className="btn ghost" href={`/payroll/${run.id}/payslips?line=${l.id}`}>Payslip</a>;

  const notes = (l: Line) => [l.oneOff ? `+${money(l.oneOff)} ${l.oneOffNote || "one-off"}` : "", l.otherDeductions ? `−${money(l.otherDeductions)} ${l.deductionNote || "deduction"}` : "", l.exempt ? "Minimum wage, PAYE exempt" : ""].filter(Boolean).join(" · ");

  return (
    <div className="wrap">
      <div className="head">
        <div className="titles"><Link className="small" href="/payroll">Back to staff payroll</Link>
          <h1>Payroll: {label} {draft ? <span className="chip dot warn">Draft</span> : owing.length ? <span className="chip dot stamp">Approved</span> : <span className="chip dot ok">Paid</span>}</h1>
          <p className="lede">Pay date {fmtDate(run.payDate)} · {lines.length} {lines.length === 1 ? "person" : "people"}{run.approvedAt ? ` · approved ${fmtDate(run.approvedAt)}` : ""}</p></div>
        {!draft && <a className="btn" href={`/payroll/${run.id}/payslips`}><Download />All payslips</a>}
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      <div className="figs">
        <div className="fig lead"><span className="k">Gross pay</span><span className="v">{money(t.gross)}</span><span className="s">Salaries, allowances and one-off pay</span></div>
        <div className="fig"><span className="k">PAYE</span><span className="v">{money(t.paye)}</span><span className="s">Due by {fmtDate(payeDueDate(run.payDate))}</span></div>
        <div className="fig"><span className="k">Pension</span><span className="v">{money(t.pensionEmployee + t.pensionEmployer)}</span><span className="s">{money(t.pensionEmployee)} staff + {money(t.pensionEmployer)} employer</span></div>
        <div className="fig"><span className="k">Net pay</span><span className="v">{money(t.net)}</span><span className="s">Cost to the business {money(t.employerCost)}</span></div>
      </div>

      {draft && (
        <section className="panel">
          <div className="panel-h"><h2>Check and approve</h2></div>
          <p className="small muted" style={{ marginTop: 0 }}>Each line is worked out from the employee&apos;s record. Add bonuses, overtime or deductions with <b>Adjust</b>. If you change an employee&apos;s salary or the rates, refresh to pull the change in. Approving posts the payroll to your books; nothing is paid until you record it below.</p>
          {gaps.length > 0 && (
            <div className="note warn"><b>Missing details for the remittance schedules</b>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{gaps.map((g) => <li key={g.l.id}><Link href={`/payroll/employees/${g.l.employeeId}`}>{g.l.name}</Link>: {g.miss.join(", ")}</li>)}</ul>
              <span className="small">You can still approve; add them before you send the schedules.</span></div>
          )}
          <div className="row end" style={{ gap: 8 }}>
            <form action={removeRun}><H /><ConfirmButton confirmLabel="Confirm delete">Delete draft</ConfirmButton></form>
            <form action={runAction}><H /><input type="hidden" name="op" value="refresh" /><SubmitButton className="" pendingLabel="Refreshing…">Refresh from employee records</SubmitButton></form>
            <form action={runAction}><H /><input type="hidden" name="op" value="approve" /><SubmitButton pendingLabel="Approving…">Approve and post</SubmitButton></form>
          </div>
        </section>
      )}

      <section className="panel flush">
        <div className="tbl desk-only"><table className="data">
          <caption className="sr-only">Payroll lines for {label}</caption>
          <thead><tr><th>Employee</th><th className="r">Gross</th><th className="r">Pension</th><th className="r">NHF</th><th className="r">PAYE</th><th className="r">Other</th><th className="r">Net pay</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{lines.map((l) => (
            <tr key={l.id}>
              <td><b>{l.name}</b><div className="hint">{[l.staffId, l.taxState, notes(l)].filter(Boolean).join(" · ")}</div></td>
              <td className="r">{money(l.gross)}</td><td className="r">{money(l.pensionEmployee)}</td><td className="r">{money(l.nhf)}</td>
              <td className="r">{money(l.paye)}</td><td className="r">{money(l.otherDeductions)}</td><td className="r"><b>{money(l.net)}</b></td>
              <td className="act"><Adjust l={l} /></td>
            </tr>))}
            <tr className="total"><td>Total</td><td className="r">{money(t.gross)}</td><td className="r">{money(t.pensionEmployee)}</td><td className="r">{money(t.nhf)}</td><td className="r">{money(t.paye)}</td><td className="r">{money(t.otherDeductions)}</td><td className="r">{money(t.net)}</td><td /></tr>
          </tbody>
        </table></div>
        <ul className="cardlist rows mob-only" aria-label={`Payroll lines for ${label}`}>{lines.map((l) => (
          <li key={l.id}>
            <div className="cl-top"><b>{l.name}</b><span className="amt">{money(l.net)}</span></div>
            {notes(l) && <div className="muted small">{notes(l)}</div>}
            <dl className="cl-dl">
              <div><dt>Gross</dt><dd>{money(l.gross)}</dd></div>
              <div><dt>PAYE</dt><dd>{money(l.paye)}</dd></div>
              <div><dt>Pension</dt><dd>{money(l.pensionEmployee)}</dd></div>
              <div><dt>NHF</dt><dd>{money(l.nhf)}</dd></div>
            </dl>
            <div className="cl-acts"><Adjust l={l} /></div>
          </li>))}</ul>
      </section>

      {!draft && (
        <section className="panel" id="payments">
          <div className="panel-h"><h2>Payments</h2><span className="hint">Each one is added to the cash book when you record it</span></div>
          <ul className="attempts payrows">{kinds.map((k) => {
            const p = pays.find((x) => x.kind === k);
            const due = DUE[k]?.(run.payDate);
            return (
              <li key={k}>
                <div><b>{REMIT[k].label}</b><span className="hint">To {REMIT[k].to}{due ? ` · due by ${fmtDate(due)}` : ""}</span></div>
                <div className="r"><b>{money(REMIT[k].amount(t))}</b>{p ? <span className="chip dot ok">Paid {fmtDate(p.date)}</span> : due && due < new Date().toISOString().slice(0, 10) ? <span className="chip dot bad">Overdue</span> : null}</div>
                <div className="payform">{p ? (
                  <form action={runAction} className="row end" style={{ gap: 8, alignItems: "center" }}><H /><input type="hidden" name="op" value="unpay" /><input type="hidden" name="kind" value={k} />
                    {p.ref && <span className="hint">Ref {p.ref}</span>}<ConfirmButton confirmLabel="Confirm undo">Undo</ConfirmButton></form>
                ) : (
                  <form action={runAction} className="row" style={{ gap: 8, alignItems: "flex-end" }}><H /><input type="hidden" name="op" value="pay" /><input type="hidden" name="kind" value={k} />
                    <label className="f" htmlFor={`pd-${k}`} style={{ flex: "1 1 140px" }}>Paid on<input id={`pd-${k}`} name="date" type="date" defaultValue={run.payDate} required /></label>
                    <label className="f" htmlFor={`pr-${k}`} style={{ flex: "1 1 140px" }}>Reference<input id={`pr-${k}`} name="ref" maxLength={80} placeholder="Optional" /></label>
                    <SubmitButton className="" pendingLabel="Recording…">Record paid</SubmitButton>
                  </form>
                )}</div>
              </li>);
          })}</ul>
          {!pays.length && <form action={runAction} className="row end" style={{ marginTop: 12 }}><H /><input type="hidden" name="op" value="unapprove" /><ConfirmButton confirmLabel="Confirm undo approval">Undo approval</ConfirmButton></form>}
        </section>
      )}

      {!draft && (
        <section className="panel">
          <div className="panel-h"><h2>Payslips and schedules</h2></div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <a className="btn" href={`/payroll/${run.id}/payslips`}><Download />All payslips (PDF)</a>
            <a className="btn" href={`/payroll/${run.id}/export/summary`}><FileSpreadsheet />Payroll summary</a>
            <a className="btn" href={`/payroll/${run.id}/export/paye`}><FileSpreadsheet />PAYE schedule</a>
            {t.pensionEmployee + t.pensionEmployer > 0 && <a className="btn" href={`/payroll/${run.id}/export/pension`}><FileSpreadsheet />Pension schedule</a>}
            {t.nhf > 0 && <a className="btn" href={`/payroll/${run.id}/export/nhf`}><FileSpreadsheet />NHF schedule</a>}
            <a className="btn" href={`/payroll/${run.id}/export/bank`}><FileSpreadsheet />Bank payment list</a>
          </div>
          <p className="hint">Schedules are CSV files with the columns state revenue services, pension administrators and the FMBN ask for. They contain tax and pension numbers and bank details: store and send them securely.</p>
          {mailConfigured() ? (
            <form action={emailPayslips} className="row end" style={{ marginTop: 8 }}><H /><SubmitButton className="" pendingLabel="Sending…"><Mail />Email payslips to staff</SubmitButton></form>
          ) : <p className="hint">Email sending isn&apos;t set up on this server, so payslips can&apos;t be emailed from here.</p>}
        </section>
      )}
    </div>
  );
}
