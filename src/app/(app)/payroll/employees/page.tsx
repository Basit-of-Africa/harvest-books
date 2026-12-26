import Link from "next/link";
import { Plus } from "lucide-react";
import { can, requireBusiness } from "@/lib/auth";
import { fmtDate, money, toNum, todayISO } from "@/lib/format";
import { computeLine } from "@/lib/payroll-math";
import { activeIn, listEmployees, payrollSettings } from "@/lib/payroll";
import { Flash } from "@/components/Flash";
import { NoAccess } from "../NoAccess";

export const metadata = { title: "Employees" };

export default async function Employees({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  if (!can(ctx.role, "accountant")) return <NoAccess />;
  const sp = await searchParams;
  const s = payrollSettings(ctx.business);
  const month = todayISO().slice(0, 7);
  const q = (sp.q ?? "").trim().toLowerCase().slice(0, 80);
  const all = await listEmployees(ctx.business.id);
  const rows = all.filter((e) => !q || [e.name, e.staffId, e.jobTitle, e.email].join(" ").toLowerCase().includes(q)).map((e) => ({
    e, active: activeIn(e, month),
    calc: computeLine({ basic: toNum(e.basic), housing: toNum(e.housing), transport: toNum(e.transport), otherAllowances: toNum(e.otherAllowances), oneOff: 0, otherDeductions: 0, annualRent: toNum(e.annualRent), annualReliefs: toNum(e.annualReliefs), pension: e.pension, nhf: e.nhf }, s),
  })).sort((a, b) => Number(b.active) - Number(a.active) || a.e.name.localeCompare(b.e.name));
  const status = (r: (typeof rows)[number]) => r.active ? <span className="chip dot ok">Active</span> : r.e.endDate && r.e.endDate < `${month}-01` ? <span className="chip">Left {fmtDate(r.e.endDate)}</span> : <span className="chip dot warn">Starts {fmtDate(r.e.startDate)}</span>;
  return (
    <div className="wrap">
      <div className="head">
        <div className="titles"><Link className="small" href="/payroll">Back to staff payroll</Link><h1>Employees</h1>
          <p className="lede">Salaries and allowances are monthly. Tax numbers and bank details are stored encrypted and shown only to the owner and accountants.</p></div>
        <Link className="btn primary" href="/payroll/employees/new"><Plus />Add employee</Link>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      <section className="panel flush">
        {!all.length ? <div className="empty"><b>No employees yet</b><span>Add each member of staff once; payroll works out every month from these records.</span><Link className="btn primary" href="/payroll/employees/new">Add an employee</Link></div> : (<>
          <form className="list-tools" method="get" role="search" style={{ padding: "16px 22px" }}>
            <label className="f" htmlFor="q" style={{ flex: "1 1 240px" }}><span className="sr-only">Search employees</span><input id="q" name="q" type="search" placeholder="Search by name, staff ID or job" defaultValue={sp.q ?? ""} /></label>
            <button className="btn" type="submit">Search</button>
          </form>
          {!rows.length ? <div className="empty"><b>Nothing matches</b><span>Try another name or clear the search.</span></div> : (<>
            <div className="tbl desk-only"><table className="data">
              <caption className="sr-only">Employees</caption>
              <thead><tr><th>Name</th><th>Status</th><th className="r">Gross a month</th><th className="r">PAYE</th><th className="r">Pension</th><th className="r">Net pay</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.e.id}>
                  <td><Link className="rowlink" href={`/payroll/employees/${r.e.id}`}>{r.e.name}</Link><div className="hint">{[r.e.staffId, r.e.jobTitle].filter(Boolean).join(" · ") || "—"}</div></td>
                  <td>{status(r)}</td>
                  <td className="r">{money(r.calc.gross)}</td><td className="r">{r.calc.exempt ? <span className="hint">Exempt</span> : money(r.calc.paye)}</td>
                  <td className="r">{r.e.pension ? money(r.calc.pensionEmployee) : <span className="hint">Off</span>}</td><td className="r"><b>{money(r.calc.net)}</b></td>
                </tr>))}</tbody>
            </table></div>
            <ul className="cardlist rows mob-only" aria-label="Employees">{rows.map((r) => (
              <li key={r.e.id}>
                <div className="cl-top"><Link className="rowlink" href={`/payroll/employees/${r.e.id}`}>{r.e.name}</Link><span className="amt">{money(r.calc.net)}</span></div>
                <div className="muted small">{[r.e.staffId, r.e.jobTitle].filter(Boolean).join(" · ")}</div>
                <dl className="cl-dl">
                  <div><dt>Status</dt><dd>{status(r)}</dd></div>
                  <div><dt>Gross</dt><dd>{money(r.calc.gross)}</dd></div>
                  <div><dt>PAYE</dt><dd>{r.calc.exempt ? "Exempt" : money(r.calc.paye)}</dd></div>
                  <div><dt>Pension</dt><dd>{r.e.pension ? money(r.calc.pensionEmployee) : "Off"}</dd></div>
                </dl>
              </li>))}</ul>
          </>)}
        </>)}
      </section>
    </div>
  );
}
