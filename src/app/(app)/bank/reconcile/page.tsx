import Link from "next/link";
import { ArrowLeft, BadgeCheck } from "lucide-react";
import { can, requireBusiness } from "@/lib/auth";
import { reconciliationAt, reconciliationHistory } from "@/lib/bank";
import { fmtDate, isISODate, money, toNum, todayISO } from "@/lib/format";
import { Flash } from "@/components/Flash";
import { PrintButton } from "@/components/PrintButton";
import { SubmitButton } from "@/components/SubmitButton";
import { saveReconciliation } from "../actions";

export const metadata = { title: "Reconcile the bank" };

export default async function Reconcile({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  const sp = await searchParams;
  const edit = can(ctx.role, "accountant");
  const first = await reconciliationAt(ctx.business.id, isISODate(sp.asAt) ? sp.asAt : todayISO());
  // Default to the last statement date, where the statement balance is known.
  const asAt = isISODate(sp.asAt) ? sp.asAt : first.lastLineDate ?? todayISO();
  const raw = (sp.balance ?? "").replace(/,/g, "");
  const override = raw && Number.isFinite(Number(raw)) ? toNum(raw) : undefined;
  const [rec, history] = await Promise.all([reconciliationAt(ctx.business.id, asAt, override), reconciliationHistory(ctx.business.id)]);
  const r = rec.result;
  const deposits = rec.uncleared.filter((u) => u.amount > 0), payments = rec.uncleared.filter((u) => u.amount < 0);

  return (
    <div className="wrap report">
      <div className="head">
        <div className="titles">
          <Link href="/bank" className="small back no-print"><ArrowLeft size={14} />Matching</Link>
          <h1>Bank reconciliation statement</h1>
          <p className="lede">{ctx.business.name} · Cash at bank at {fmtDate(asAt)}</p>
        </div>
        <div className="row no-print"><PrintButton /></div>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      {!rec.start ? (
        <section className="panel"><div className="empty"><b>No bank statement yet</b><span><Link href="/bank">Import a statement</Link> to reconcile against it.</span></div></section>
      ) : (
        <>
          <form className="period no-print" method="get">
            <label className="row small muted" htmlFor="asAt">At <input id="asAt" name="asAt" type="date" defaultValue={asAt} /></label>
            <label className="row small muted" htmlFor="balance">Statement balance (₦)
              <input id="balance" name="balance" inputMode="decimal" style={{ width: 160 }} defaultValue={override ?? rec.statementBalanceFromFile ?? ""} placeholder="From your statement" /></label>
            <button type="submit">Apply</button>
            {rec.statementBalanceFromFile !== null && override === undefined && <span className="hint">Balance read from the statement line on {fmtDate(rec.lastLineDate)}.</span>}
          </form>

          <section className="panel flush">
            {r && <div className="report-check"><span className={`chip dot ${r.balanced ? "ok" : "bad"}`}>{r.balanced ? "The bank and the cash book agree" : rec.unrecorded.length ? `${rec.unrecorded.length} statement line${rec.unrecorded.length === 1 ? "" : "s"} still to match or record` : `Difference ${money(r.difference)}`}</span></div>}
            <div className="tbl"><table className="statement">
              <thead><tr><th>Item</th><th className="r">Amount</th></tr></thead>
              <tbody>
                <tr className="st-total"><td>Balance per bank statement</td><td className="r">{rec.statementBalance === null ? "Enter it above" : money(rec.statementBalance)}</td></tr>
                <tr className="st-heading"><th colSpan={2}>Add: deposits not yet on the statement</th></tr>
                {deposits.map((u) => <tr key={u.id} className="st-line"><td><span className="code">{fmtDate(u.date)}</span>{u.description}</td><td className="r">{money(u.amount)}</td></tr>)}
                <tr className="st-subtotal"><td>Deposits in transit</td><td className="r">{money(r?.depositsInTransit ?? deposits.reduce((s, u) => s + u.amount, 0))}</td></tr>
                <tr className="st-heading"><th colSpan={2}>Less: payments not yet on the statement</th></tr>
                {payments.map((u) => <tr key={u.id} className="st-line"><td><span className="code">{fmtDate(u.date)}</span>{u.description}</td><td className="r">{money(-u.amount)}</td></tr>)}
                <tr className="st-subtotal"><td>Unpresented payments</td><td className="r">{money(r?.unpresentedPayments ?? -payments.reduce((s, u) => s + u.amount, 0))}</td></tr>
                {rec.unrecorded.length > 0 && <>
                  <tr className="st-heading"><th colSpan={2}>Less: on the statement but not in the cash book</th></tr>
                  {rec.unrecorded.map((u) => <tr key={u.id} className="st-line"><td><span className="code">{fmtDate(u.date)}</span>{u.description}</td><td className={`r${toNum(u.amount) < 0 ? " neg" : ""}`}>{money(toNum(u.amount))}</td></tr>)}
                  <tr className="st-subtotal"><td>Not yet recorded (<Link href="/bank#match">match them</Link>)</td><td className="r">{money(r?.unrecorded ?? 0)}</td></tr>
                </>}
                {r && <tr className="st-total"><td>Adjusted bank balance</td><td className="r">{money(r.adjusted)}</td></tr>}
                <tr className="st-total"><td>Balance per cash book (account 1000)</td><td className="r">{money(rec.bookBalance)}</td></tr>
                {r && <tr className="st-subtotal"><td>Difference</td><td className={`r${r.difference ? " neg" : ""}`}>{money(r.difference)}</td></tr>}
              </tbody>
            </table></div>
          </section>

          {r && !r.balanced && rec.unrecorded.length === 0 && (
            <div className="note warn no-print">
              <b>Still a difference?</b> Check that the statement balance is for the same date; that the cash book&apos;s opening balance in setup matches the bank on the day before your first imported statement ({fmtDate(rec.start)}); and look for amounts typed wrongly in the cash book.
            </div>
          )}

          {edit && r?.balanced && (
            <form action={saveReconciliation} className="panel no-print grid" style={{ gap: 12 }}>
              <input type="hidden" name="asAt" value={asAt} />
              <input type="hidden" name="statementBalance" value={String(rec.statementBalance)} />
              <label className="f" htmlFor="notes">Notes (optional)<input id="notes" name="notes" maxLength={500} placeholder="For example: checked against the paper statement" /></label>
              <div className="row end"><SubmitButton><BadgeCheck />Mark reconciled at {fmtDate(asAt)}</SubmitButton></div>
            </form>
          )}
        </>
      )}

      {history.length > 0 && (
        <section className="panel flush">
          <div className="panel-h" style={{ padding: "20px 22px 0" }}><h2>Completed reconciliations</h2></div>
          <div className="tbl"><table>
            <thead><tr><th>At</th><th className="r">Statement</th><th className="r">Cash book</th><th className="r">In transit</th><th className="r">Unpresented</th><th>By</th><th>Notes</th></tr></thead>
            <tbody>{history.map(({ r: h, by }) => (
              <tr key={h.id}><td className="d"><Link href={`/bank/reconcile?asAt=${h.asAt}`}>{fmtDate(h.asAt)}</Link></td><td className="r">{money(h.statementBalance)}</td><td className="r">{money(h.bookBalance)}</td>
                <td className="r">{money(h.depositsInTransit)}</td><td className="r">{money(h.unpresentedPayments)}</td><td>{by ?? "Former member"}<div className="hint">{fmtDate(h.createdAt)}</div></td><td>{h.notes}</td></tr>))}</tbody>
          </table></div>
        </section>
      )}
    </div>
  );
}
