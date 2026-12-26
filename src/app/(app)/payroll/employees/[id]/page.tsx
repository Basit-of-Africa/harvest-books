import Link from "next/link";
import { notFound } from "next/navigation";
import { can, requireBusiness } from "@/lib/auth";
import { money, toNum } from "@/lib/format";
import { NG_STATES } from "@/lib/ng-states";
import { computeLine } from "@/lib/payroll-math";
import { getEmployee, masked, payrollSettings, readSensitive } from "@/lib/payroll";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { clearEmployeeField, deleteEmployee, saveEmployee } from "../../actions";
import { NoAccess } from "../../NoAccess";

export const metadata = { title: "Employee" };

export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  if (!can(ctx.role, "accountant")) return <NoAccess />;
  const { id } = await params;
  const sp = await searchParams;
  const isNew = id === "new";
  const e = isNew ? null : await getEmployee(ctx.business.id, id);
  if (!isNew && !e) notFound();
  const sec = e ? readSensitive(e) : {};
  const calc = e ? computeLine({ basic: toNum(e.basic), housing: toNum(e.housing), transport: toNum(e.transport), otherAllowances: toNum(e.otherAllowances), oneOff: 0, otherDeductions: 0, annualRent: toNum(e.annualRent), annualReliefs: toNum(e.annualReliefs), pension: e.pension, nhf: e.nhf }, payrollSettings(ctx.business)) : null;
  const v = (k: string) => (e ? String((e as Record<string, unknown>)[k] ?? "") : "");
  const num = (k: string) => (e && toNum((e as Record<string, unknown>)[k]) ? String(toNum((e as Record<string, unknown>)[k])) : "");
  const T = ({ k, label, hint, ...rest }: { k: string; label: string; hint?: string; [x: string]: unknown }) => (
    <label className="f" htmlFor={k}>{label}<input id={k} name={k} defaultValue={v(k)} {...rest} />{hint && <span className="hint">{hint}</span>}</label>);
  const M = ({ k, label, hint, required }: { k: string; label: string; hint?: string; required?: boolean }) => (
    <label className="f" htmlFor={k}>{label}<input id={k} name={k} inputMode="decimal" placeholder="0" defaultValue={num(k)} required={required} />{hint && <span className="hint">{hint}</span>}</label>);
  /** Sealed fields: never put the saved value back in the page; show only its last characters. */
  const S = ({ k, label, hint, ...rest }: { k: keyof typeof sec; label: string; hint?: string; [x: string]: unknown }) => (
    <label className="f" htmlFor={k}>{label}<input id={k} name={k} autoComplete="off" placeholder={sec[k] ? `Saved ${masked(sec[k])}` : ""} title={sec[k] ? "Saved. Type a new value to replace it." : undefined} {...rest} />{hint && <span className="hint">{hint}</span>}</label>);
  return (
    <div className="wrap">
      <div className="head"><div className="titles"><Link className="small" href="/payroll/employees">Back to employees</Link><h1>{e ? e.name : "Add employee"}</h1>
        {e && <p className="lede">{[e.staffId, e.jobTitle].filter(Boolean).join(" · ")}</p>}</div></div>
      <Flash ok={sp.ok} err={sp.err} />
      <div className={e ? "detail" : ""}>
        <form action={saveEmployee} className="grid" style={{ gap: 18 }}>
          <input type="hidden" name="id" value={e?.id ?? ""} />
          <section className="panel"><div className="panel-h"><h2>Details</h2></div><div className="grid g3">
            <T k="name" label="Full name" required maxLength={120} />
            <T k="staffId" label="Staff ID" maxLength={40} />
            <T k="jobTitle" label="Job title" maxLength={80} />
            <T k="email" label="Email" type="email" maxLength={200} hint="For emailing payslips" />
            <T k="phone" label="Phone" maxLength={40} />
            <label className="f" htmlFor="taxState">State of residence<select id="taxState" name="taxState" defaultValue={v("taxState")}><option value="">Choose…</option>{NG_STATES.map((s) => <option key={s}>{s}</option>)}</select><span className="hint">PAYE is paid to this state</span></label>
            <T k="startDate" label="Start date" type="date" />
            <T k="endDate" label="Leaving date" type="date" hint="Leave blank while employed" />
          </div></section>
          <section className="panel"><div className="panel-h"><h2>Monthly pay</h2></div><div className="grid g4">
            <M k="basic" label="Basic salary (₦)" required />
            <M k="housing" label="Housing allowance (₦)" />
            <M k="transport" label="Transport allowance (₦)" />
            <M k="otherAllowances" label="Other allowances (₦)" hint="Taxed, but not pensionable" />
          </div></section>
          <section className="panel"><div className="panel-h"><h2>Tax reliefs and contributions</h2></div>
            <div className="grid g3">
              <M k="annualRent" label="Rent paid a year (₦)" hint="20% of it is tax-free, up to ₦500,000. Keep the tenancy agreement or receipts." />
              <M k="annualReliefs" label="Other reliefs a year (₦)" hint="NHIS, life assurance premiums, mortgage interest on the home they live in" />
              <div className="grid" style={{ gap: 10, alignContent: "start" }}>
                <label className="check" htmlFor="pension"><input id="pension" name="pension" type="checkbox" defaultChecked={e ? e.pension : true} />Contributory pension</label>
                <label className="check" htmlFor="nhf"><input id="nhf" name="nhf" type="checkbox" defaultChecked={e ? e.nhf : true} />National Housing Fund</label>
              </div>
            </div>
          </section>
          <section className="panel"><div className="panel-h"><h2>Identifiers and bank</h2><span className="hint">Encrypted. Saved values are never shown in full.</span></div><div className="grid g3">
            <S k="tin" label="Tax ID (TIN)" maxLength={20} />
            <S k="rsaPin" label="Pension RSA PIN" maxLength={20} hint="PEN followed by 12 digits" />
            <label className="f" htmlFor="pfa">Pension fund administrator<input id="pfa" name="pfa" defaultValue={sec.pfa ?? ""} maxLength={80} /></label>
            <S k="nhfNumber" label="NHF number" maxLength={20} />
            <label className="f" htmlFor="bankName">Bank<input id="bankName" name="bankName" defaultValue={sec.bankName ?? ""} maxLength={80} /></label>
            <S k="accountNumber" label="Account number" inputMode="numeric" maxLength={10} hint="10 digits (NUBAN)" />
            <label className="f" htmlFor="accountName">Account name<input id="accountName" name="accountName" defaultValue={sec.accountName ?? ""} maxLength={120} /></label>
          </div></section>
          <div className="row end"><SubmitButton pendingLabel="Saving…">{e ? "Save employee" : "Add employee"}</SubmitButton></div>
        </form>
        {e && calc && (
          <aside className="side">
            <section className="panel">
              <div className="panel-h"><h2>A normal month</h2></div>
              <dl className="kv">
                <dt>Gross pay</dt><dd>{money(calc.gross)}</dd>
                <dt>Pension (employee)</dt><dd>−{money(calc.pensionEmployee)}</dd>
                <dt>NHF</dt><dd>−{money(calc.nhf)}</dd>
                <dt>PAYE{calc.exempt ? " (minimum wage, exempt)" : ""}</dt><dd>−{money(calc.paye)}</dd>
                <span className="sep" /><dt className="strong">Net pay</dt><dd>{money(calc.net)}</dd>
                <span className="sep" /><dt>Employer pension</dt><dd>{money(calc.pensionEmployer)}</dd>
                <dt>NSITF</dt><dd>{money(calc.nsitf)}</dd>
                <dt className="strong">Cost to the business</dt><dd>{money(calc.employerCost)}</dd>
              </dl>
              <p className="hint" style={{ marginBottom: 0 }}>Chargeable income {money(calc.chargeable)} a year after pension, NHF, reliefs and {money(calc.rentRelief)} rent relief.</p>
            </section>
            {(sec.tin || sec.rsaPin || sec.nhfNumber || sec.accountNumber) && (
              <section className="panel"><div className="panel-h"><h2>Saved identifiers</h2></div>
                <ul className="attempts">{(["tin", "rsaPin", "nhfNumber", "accountNumber"] as const).filter((k) => sec[k]).map((k) => (
                  <li key={k}><div><b>{{ tin: "TIN", rsaPin: "RSA PIN", nhfNumber: "NHF number", accountNumber: "Account number" }[k]}</b><span className="hint mono-s">{masked(sec[k])}</span></div>
                    <div className="r"><form action={clearEmployeeField}><input type="hidden" name="id" value={e.id} /><input type="hidden" name="field" value={k} /><ConfirmButton confirmLabel="Confirm clear">Clear</ConfirmButton></form></div></li>))}</ul>
              </section>
            )}
            <section className="panel"><div className="panel-h"><h2>Remove</h2></div>
              <p className="small muted" style={{ marginTop: 0 }}>When someone leaves, set a leaving date instead: their payroll history is kept for tax and pension records. Only people never paid through payroll can be deleted.</p>
              <form action={deleteEmployee} className="row end"><input type="hidden" name="id" value={e.id} /><ConfirmButton confirmLabel="Confirm delete">Delete employee</ConfirmButton></form>
            </section>
          </aside>
        )}
      </div>
    </div>
  );
}
