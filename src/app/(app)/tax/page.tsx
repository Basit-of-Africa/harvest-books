import Link from "next/link";
import { CalendarClock, Download, FileCheck2, Percent, Receipt } from "lucide-react";
import { can, requireBusiness } from "@/lib/auth";
import { fmtDate, money, toNum, todayISO } from "@/lib/format";
import { periodLabel } from "@/lib/payroll-math";
import { isMonth, prevMonth } from "@/lib/tax-math";
import { taxOverview, vatMonth, whtMonth } from "@/lib/tax";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { taxAction } from "./actions";

export const metadata = { title: "VAT and withholding tax" };

const SOURCE: Record<string, string> = { sale: "Sales book", purchase: "Purchases book", invoice: "Invoice", credit_note: "Credit note", petty: "Petty cash", asset: "Assets", opening: "Opening balances" };

export default async function Tax({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  const sp = await searchParams;
  const b = ctx.business;
  const edit = can(ctx.role, "accountant");
  const thisMonth = todayISO().slice(0, 7);
  const period = isMonth(sp.period ?? "") && sp.period! <= thisMonth ? sp.period! : prevMonth(thisMonth);
  const months = Array.from({ length: 12 }, (_, i) => { let p = thisMonth; for (let k = 0; k <= i; k++) p = prevMonth(p); return p; });
  const [vat, wht, overview] = await Promise.all([vatMonth(b.id, period), whtMonth(b.id, period), taxOverview(b.id, months.slice(0, 6))]);
  const ended = period < thisMonth;
  const late = (due: string) => due < todayISO();
  const shown = vat.filed ? { output: toNum(vat.filed.output), input: toNum(vat.filed.input), creditBroughtForward: toNum(vat.filed.creditBroughtForward), payable: toNum(vat.filed.payable), creditCarriedForward: toNum(vat.filed.creditCarriedForward) } : vat.live;
  const H = (p: string) => `/tax?period=${p}`;

  return (
    <div className="wrap">
      <div className="head">
        <div className="titles"><h1>VAT and withholding tax</h1>
          <p className="lede">Your monthly VAT return and withholding tax schedule, worked out from your books. File them on the NRS portal (TaxPro Max) by the 21st of the following month, then record them here so your books match. VAT is 7.5% under the Nigeria Tax Act 2025.</p></div>
        <form className="row" style={{ gap: 8, alignItems: "flex-end" }}>
          <label className="f" htmlFor="period" style={{ margin: 0 }}>Month<select id="period" name="period" defaultValue={period}>
            {[thisMonth, ...months].map((m) => <option key={m} value={m}>{periodLabel(m)}</option>)}</select></label>
          <button className="btn" type="submit">Show</button>
        </form>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      <div className="figs">
        <div className="fig lead"><span className="ico" aria-hidden="true"><Receipt /></span><span className="k">VAT to pay, {periodLabel(period)}</span><span className="v">{money(shown.payable)}</span><span className="s">{shown.creditCarriedForward ? `Credit of ${money(shown.creditCarriedForward)} carries forward` : vat.filed ? (vat.payment ? `Paid ${fmtDate(vat.payment.date)}` : "Filed, not yet paid") : "Not filed yet"}</span></div>
        <div className="fig"><span className="ico" aria-hidden="true"><Percent /></span><span className="k">WHT to remit</span><span className="v">{money(wht.totalDeducted)}</span><span className="s">{wht.payment ? `Paid ${fmtDate(wht.payment.date)}` : wht.totalDeducted ? `${wht.deducted.length} deduction${wht.deducted.length === 1 ? "" : "s"} from suppliers` : "Nothing deducted"}</span></div>
        <div className="fig"><span className="ico" aria-hidden="true"><FileCheck2 /></span><span className="k">WHT credit notes</span><span className="v">{money(wht.totalSuffered)}</span><span className="s">Deducted by customers; counts against your income tax</span></div>
        <div className="fig"><span className="ico gold" aria-hidden="true"><CalendarClock /></span><span className="k">Due by</span><span className="v">{fmtDate(vat.due)}</span><span className="s">{late(vat.due) && (!vat.filed || (shown.payable > 0 && !vat.payment)) ? "Past due: penalties and interest may apply" : "Return and payment"}</span></div>
      </div>

      <section className="panel" id="vat">
        <div className="panel-h"><h2>VAT return, {periodLabel(period)}</h2>
          <span className="row" style={{ gap: 8 }}>
            {vat.filed ? <span className="chip"><span className="dot ok" />Filed {fmtDate(vat.filed.filedAt)}{vat.filed.reference ? ` · ${vat.filed.reference}` : ""}</span> : <span className="chip"><span className="dot warn" />Not filed</span>}
            <a className="btn ghost" href={`/tax/${period}/export/vat`}><Download />CSV</a>
          </span>
        </div>
        {vat.changedSinceFiling && <p className="note warn">Your books have changed since this return was filed: they now show output VAT {money(vat.live.output)} and input VAT {money(vat.live.input)}. If the filed return was wrong, file a correction on the NRS portal, then reopen and refile it here.</p>}
        <div className="scroll-x"><table className="data kv-table">
          <tbody>
            <tr><th scope="row">Output VAT on sales and invoices</th><td className="num">{money(shown.output)}</td></tr>
            <tr><th scope="row">Less input VAT on purchases</th><td className="num">({money(shown.input)})</td></tr>
            {shown.creditBroughtForward > 0 && <tr><th scope="row">Less credit brought forward</th><td className="num">({money(shown.creditBroughtForward)})</td></tr>}
            <tr className="total"><th scope="row">{shown.creditCarriedForward ? "Credit carried forward" : "VAT payable"}</th><td className="num">{money(shown.creditCarriedForward || shown.payable)}</td></tr>
          </tbody>
        </table></div>
        {edit && (
          <div className="row" style={{ gap: 12, marginTop: 16, flexWrap: "wrap", alignItems: "flex-end" }}>
            {!vat.filed && (ended ? (
              <form action={taxAction} className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                <input type="hidden" name="op" value="vat_file" /><input type="hidden" name="period" value={period} />
                <label className="f" htmlFor="vref" style={{ margin: 0 }}>NRS acknowledgement (optional)<input id="vref" name="ref" maxLength={80} /></label>
                <SubmitButton pendingLabel="Recording…">{vat.lines.length ? "Mark as filed" : "Mark nil return as filed"}</SubmitButton>
              </form>
            ) : <p className="hint">You can file {periodLabel(period)} once the month has ended.</p>)}
            {vat.filed && shown.payable > 0 && !vat.payment && (
              <form action={taxAction} className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                <input type="hidden" name="op" value="vat_pay" /><input type="hidden" name="period" value={period} /><input type="hidden" name="id" value={vat.filed.id} />
                <label className="f" htmlFor="vdate" style={{ margin: 0 }}>Paid on<input id="vdate" name="date" type="date" defaultValue={todayISO()} required /></label>
                <label className="f" htmlFor="vpref" style={{ margin: 0 }}>Payment reference<input id="vpref" name="ref" maxLength={80} /></label>
                <SubmitButton pendingLabel="Recording…">Record {money(shown.payable)} paid</SubmitButton>
              </form>
            )}
            {vat.payment && (
              <form action={taxAction}><input type="hidden" name="op" value="vat_unpay" /><input type="hidden" name="period" value={period} /><input type="hidden" name="id" value={vat.filed!.id} />
                <ConfirmButton className="btn ghost" confirmLabel="Click again to remove">Undo payment</ConfirmButton></form>
            )}
            {vat.filed && !vat.payment && !vat.laterFiled && (
              <form action={taxAction}><input type="hidden" name="op" value="vat_unfile" /><input type="hidden" name="period" value={period} /><input type="hidden" name="id" value={vat.filed.id} />
                <ConfirmButton className="btn ghost" confirmLabel="Click again to reopen">Reopen return</ConfirmButton></form>
            )}
          </div>
        )}
        <details style={{ marginTop: 16 }}>
          <summary>The {vat.lines.length} entr{vat.lines.length === 1 ? "y" : "ies"} behind these figures</summary>
          {vat.lines.length ? (
            <div className="scroll-x"><table className="data" style={{ marginTop: 10 }}>
              <thead><tr><th scope="col">Date</th><th scope="col">Entry</th><th scope="col">From</th><th scope="col" className="num">Output VAT</th><th scope="col" className="num">Input VAT</th></tr></thead>
              <tbody>{vat.lines.map((l, i) => <tr key={i}><td>{fmtDate(l.date)}</td><td>{l.memo || "—"}</td><td>{SOURCE[l.sourceType] ?? l.sourceType}</td><td className="num">{l.output ? money(l.output) : ""}</td><td className="num">{l.input ? money(l.input) : ""}</td></tr>)}</tbody>
            </table></div>
          ) : <p className="hint" style={{ marginTop: 8 }}>No VAT this month. A VAT-registered business still files a nil return.</p>}
        </details>
      </section>

      <section className="panel" id="wht">
        <div className="panel-h"><h2>Withholding tax, {periodLabel(period)}</h2>
          <span className="row" style={{ gap: 8 }}>
            {wht.totalDeducted > 0 && (wht.payment ? <span className="chip"><span className="dot ok" />Remitted {fmtDate(wht.payment.date)}</span> : <span className="chip"><span className="dot warn" />Due {fmtDate(wht.due)}</span>)}
            <a className="btn ghost" href={`/tax/${period}/export/wht`}><Download />Schedule CSV</a>
          </span>
        </div>
        <p className="hint">Set on each purchase in the <Link href="/books/purchases">purchases book</Link>, on the amount before VAT. Rates double when the supplier has no TIN. Give each supplier a receipt for the tax you kept back. Tax kept back from individuals goes to their state revenue service instead, usually by the 30th.</p>
        {wht.deducted.length ? (
          <div className="scroll-x"><table className="data" style={{ marginTop: 10 }}>
            <thead><tr><th scope="col">Date</th><th scope="col">Supplier</th><th scope="col">For</th><th scope="col" className="num">Amount before VAT</th><th scope="col" className="num">Rate</th><th scope="col" className="num">WHT</th></tr></thead>
            <tbody>{wht.deducted.map((r) => <tr key={r.id}><td>{fmtDate(r.date)}</td><td>{r.party}</td><td>{r.what}</td><td className="num">{money(r.base)}</td><td className="num">{r.rate}%</td><td className="num">{money(r.wht)}</td></tr>)}
              <tr className="total"><th scope="row" colSpan={5}>Total to remit</th><td className="num">{money(wht.totalDeducted)}</td></tr></tbody>
          </table></div>
        ) : <p className="hint" style={{ marginTop: 8 }}>You didn&apos;t deduct withholding tax from any supplier this month.</p>}
        {edit && wht.totalDeducted > 0 && (
          <div className="row" style={{ gap: 12, marginTop: 16, flexWrap: "wrap", alignItems: "flex-end" }}>
            {wht.payment ? (
              <form action={taxAction}><input type="hidden" name="op" value="wht_unpay" /><input type="hidden" name="period" value={period} />
                <ConfirmButton className="btn ghost" confirmLabel="Click again to remove">Undo payment</ConfirmButton></form>
            ) : (
              <form action={taxAction} className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                <input type="hidden" name="op" value="wht_pay" /><input type="hidden" name="period" value={period} />
                <label className="f" htmlFor="wdate" style={{ margin: 0 }}>Paid on<input id="wdate" name="date" type="date" defaultValue={todayISO()} required /></label>
                <label className="f" htmlFor="wref" style={{ margin: 0 }}>Payment reference<input id="wref" name="ref" maxLength={80} /></label>
                <SubmitButton pendingLabel="Recording…">Record {money(wht.totalDeducted)} remitted</SubmitButton>
              </form>
            )}
          </div>
        )}
        {wht.suffered.length > 0 && <>
          <h3 style={{ marginTop: 22 }}>Credit notes from customers</h3>
          <div className="scroll-x"><table className="data" style={{ marginTop: 8 }}>
            <thead><tr><th scope="col">Date</th><th scope="col">Customer</th><th scope="col">For</th><th scope="col" className="num">Amount before VAT</th><th scope="col" className="num">Rate</th><th scope="col" className="num">WHT</th></tr></thead>
            <tbody>{wht.suffered.map((r) => <tr key={r.id}><td>{fmtDate(r.date)}</td><td>{r.party}</td><td>{r.what}</td><td className="num">{money(r.base)}</td><td className="num">{r.rate}%</td><td className="num">{money(r.wht)}</td></tr>)}</tbody>
          </table></div>
          <p className="hint">Ask each customer for their WHT receipt: you need it to claim the credit against your own income tax.</p>
        </>}
      </section>

      <section className="panel flush">
        <div className="panel-h"><h2>Recent months</h2></div>
        <div className="scroll-x"><table className="data">
          <thead><tr><th scope="col">Month</th><th scope="col">Due</th><th scope="col">VAT</th><th scope="col">WHT</th></tr></thead>
          <tbody>{overview.map((o) => (
            <tr key={o.period}>
              <td><Link href={H(o.period)}>{periodLabel(o.period)}</Link></td>
              <td>{fmtDate(o.due)}</td>
              <td>{o.filed ? <span className="chip"><span className={`dot ${o.vatPaid || !(toNum(o.filed.payable) > 0) ? "ok" : "warn"}`} />{o.vatPaid ? `Filed and paid ${money(o.filed.payable)}` : toNum(o.filed.payable) > 0 ? `Filed, ${money(o.filed.payable)} to pay` : "Filed, nothing to pay"}</span>
                : <span className="chip"><span className={`dot ${late(o.due) ? "bad" : "warn"}`} />Not filed{o.draftOutput || o.draftInput ? ` · about ${money(Math.max(0, (o.draftOutput ?? 0) - (o.draftInput ?? 0)))}` : ""}</span>}</td>
              <td>{o.whtDue ? <span className="chip"><span className={`dot ${o.whtPaid ? "ok" : late(o.due) ? "bad" : "warn"}`} />{o.whtPaid ? "Remitted" : "To remit"} {money(o.whtDue)}</span> : <span className="muted">None</span>}</td>
            </tr>))}</tbody>
        </table></div>
      </section>
    </div>
  );
}
