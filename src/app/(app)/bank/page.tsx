import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { ArrowRightLeft, CheckCheck, CircleAlert, Landmark, Link2, ListChecks, Scale } from "lucide-react";
import { db, schema } from "@/db";
import { can, requireBusiness } from "@/lib/auth";
import { ACC } from "@/lib/accounts";
import { ignoredLines, recentMatches, statements, workspace } from "@/lib/bank";
import { fmtDate, money, r2, toNum } from "@/lib/format";
import { Flash } from "@/components/Flash";
import { BankImport } from "@/components/BankImport";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import { acceptAllConfident, acceptMatch, createFromLine, ignoreLine, importBankStatement, removeStatement, unmatch } from "./actions";

export const metadata = { title: "Bank reconciliation" };

const Amount = ({ v }: { v: number }) => <span className={v < 0 ? "neg" : "pos"}>{v < 0 ? "−" : "+"}{money(Math.abs(v))}</span>;

export default async function Bank({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  const sp = await searchParams;
  const edit = can(ctx.role, "accountant");
  const biz = ctx.business.id;
  const [ws, sts, matched, ignored, accounts] = await Promise.all([
    workspace(biz), statements(biz), recentMatches(biz), ignoredLines(biz),
    db.select().from(schema.accounts).where(eq(schema.accounts.businessId, biz)).orderBy(asc(schema.accounts.code)),
  ]);
  const sug = new Map(ws.suggestions.map((s) => [s.lineId, s]));
  const bookById = new Map(ws.book.map((e) => [e.id, e]));
  const confident = ws.suggestions.filter((s) => s.confident).length;
  const others = accounts.filter((a) => a.code !== ACC.cash);
  const byCode = (c: string) => accounts.find((a) => a.code === c)?.id ?? "";
  const totalLines = sts.reduce((n, s) => n + s.s.lineCount, 0);
  const matchedCount = sts.reduce((n, s) => n + s.matched, 0);
  const unmatchedBook = ws.book.filter((e) => !ws.suggestions.some((s) => s.entryId === e.id) && ws.start && e.date >= ws.start);

  return (
    <div className="wrap">
      <div className="head">
        <div className="titles"><h1>Bank reconciliation</h1>
          <p className="lede">Import your bank statement, match each line to the cash book, record what the books are missing (bank charges, interest, transfers received), then confirm the bank balance agrees with your books.</p></div>
        <Link className="btn primary" href="/bank/reconcile"><Scale />Reconcile</Link>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      <div className="figs">
        <div className="fig lead"><span className="ico" aria-hidden="true"><Landmark /></span><span className="k">Statement lines</span><span className="v">{totalLines}</span><span className="s">{sts.length} statement{sts.length === 1 ? "" : "s"} imported</span></div>
        <div className="fig"><span className="ico" aria-hidden="true"><Link2 /></span><span className="k">Matched</span><span className="v">{matchedCount}</span><span className="s">{totalLines ? `${Math.round((matchedCount / totalLines) * 100)}% of lines` : "Nothing imported yet"}</span></div>
        <div className="fig"><span className="ico gold" aria-hidden="true"><CircleAlert /></span><span className="k">To match</span><span className="v">{ws.lines.length}</span><span className="s">{confident ? `${confident} with a confident match` : "Statement lines waiting"}</span></div>
        <div className="fig"><span className="ico gold" aria-hidden="true"><ListChecks /></span><span className="k">Not on a statement yet</span><span className="v">{unmatchedBook.length}</span><span className="s">Cash book entries since {ws.start ? fmtDate(ws.start) : "the first statement"}</span></div>
      </div>

      {edit && (
        <section className="panel">
          <div className="panel-h"><h2>Import a statement</h2><span className="hint">Lines already imported are skipped, so overlapping statements are safe</span></div>
          <BankImport action={importBankStatement} />
        </section>
      )}

      <section className="panel flush" id="match">
        <div className="panel-h" style={{ padding: "20px 22px 0" }}>
          <h2><ArrowRightLeft size={18} style={{ verticalAlign: -3, marginRight: 8 }} />To match</h2>
          {edit && confident > 0 && <form action={acceptAllConfident}><SubmitButton pendingLabel="Matching…"><CheckCheck />Accept {confident} confident match{confident === 1 ? "" : "es"}</SubmitButton></form>}
        </div>
        {ws.lines.length ? (
          <div className="tbl"><table className="bank">
            <thead><tr><th>Statement</th><th className="r">Amount</th><th>Cash book</th>{edit && <th className="r" />}</tr></thead>
            <tbody>{ws.lines.map((l) => {
              const s = sug.get(l.id), e = s ? bookById.get(s.entryId) : undefined;
              const amt = r2(toNum(l.amount));
              const sameAmount = ws.book.filter((b) => b.amount === amt && b.id !== e?.id).slice(0, 8);
              return (
                <tr key={l.id}>
                  <td><span className="d">{fmtDate(l.date)}</span><div>{l.description || "—"}</div>{l.reference && <div className="hint">Ref {l.reference}</div>}</td>
                  <td className="r"><Amount v={amt} /></td>
                  <td>
                    {e ? (
                      <div className="suggest">
                        <span className={`chip ${s!.confident ? "ok" : "warn"}`}>{s!.confident ? "Confident" : "Possible"}</span>
                        <div><span className="d">{fmtDate(e.date)}</span>{s!.days ? <span className="hint"> ({s!.days} day{s!.days === 1 ? "" : "s"} apart)</span> : null}<div>{e.description}</div></div>
                        {edit && <form action={acceptMatch}><input type="hidden" name="lineId" value={l.id} /><input type="hidden" name="entryId" value={e.id} /><SubmitButton className="primary sm">Match</SubmitButton></form>}
                      </div>
                    ) : <span className="hint">No cash book entry for this amount near this date.</span>}
                    {edit && sameAmount.length > 0 && (
                      <form action={acceptMatch} className="row pick">
                        <input type="hidden" name="lineId" value={l.id} />
                        <select name="entryId" aria-label="Another cash book entry with the same amount">{sameAmount.map((b) => <option key={b.id} value={b.id}>{fmtDate(b.date)} · {b.description.slice(0, 50)}</option>)}</select>
                        <SubmitButton className="sm">Match this</SubmitButton>
                      </form>
                    )}
                  </td>
                  {edit && (
                    <td className="r"><div className="line-acts">
                      <details className="addline">
                        <summary className="btn sm">Add to cash book</summary>
                        <form action={createFromLine} className="grid">
                          <input type="hidden" name="lineId" value={l.id} />
                          <label className="f">Account
                            <select name="accountId" defaultValue={byCode(amt < 0 ? "6600" : ACC.otherIncome) || byCode(amt < 0 ? ACC.general : ACC.otherIncome)}>
                              {others.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                            </select></label>
                          <label className="f">Description<input name="description" defaultValue={l.description.slice(0, 120)} maxLength={300} /></label>
                          <SubmitButton className="primary sm">Add and match</SubmitButton>
                        </form>
                      </details>
                      <form action={ignoreLine}><input type="hidden" name="lineId" value={l.id} /><ConfirmButton className="ghost sm" confirmLabel="Set it aside">Set aside</ConfirmButton></form>
                    </div>
                    </td>
                  )}
                </tr>
              );
            })}</tbody>
          </table></div>
        ) : (
          <div className="empty">{totalLines ? <><b>Everything is matched</b><span>Every statement line is in the cash book. <Link href="/bank/reconcile">Reconcile now</Link>.</span></> : <><b>No statement imported yet</b><span>Export a CSV statement from your bank and import it above.</span></>}</div>
        )}
      </section>

      {unmatchedBook.length > 0 && (
        <details className="panel">
          <summary>Cash book entries not on any statement yet ({unmatchedBook.length})</summary>
          <p className="hint" style={{ margin: "10px 0" }}>Usually cheques not yet presented or deposits still clearing. If one never appears on a later statement, check it was really paid or received.</p>
          <div className="tbl"><table><thead><tr><th>Date</th><th>Description</th><th className="r">Amount</th></tr></thead>
            <tbody>{unmatchedBook.map((e) => <tr key={e.id}><td className="d">{fmtDate(e.date)}</td><td>{e.description}</td><td className="r"><Amount v={e.amount} /></td></tr>)}</tbody></table></div>
        </details>
      )}

      {matched.length > 0 && (
        <details className="panel">
          <summary>Recently matched ({matched.length})</summary>
          <div className="tbl"><table><thead><tr><th>Statement</th><th>Cash book</th><th className="r">Amount</th>{edit && <th />}</tr></thead>
            <tbody>{matched.map(({ l, e }) => (
              <tr key={l.id}><td><span className="d">{fmtDate(l.date)}</span> {l.description}</td><td><span className="d">{fmtDate(e.date)}</span> {e.description}</td>
                <td className="r"><Amount v={toNum(l.amount)} /></td>
                {edit && <td className="act"><form action={unmatch}><input type="hidden" name="lineId" value={l.id} /><SubmitButton className="ghost sm">Unmatch</SubmitButton></form></td>}</tr>))}</tbody></table></div>
        </details>
      )}

      {ignored.length > 0 && (
        <details className="panel">
          <summary>Set aside ({ignored.length})</summary>
          <p className="hint" style={{ margin: "10px 0" }}>Lines you chose not to record, such as a payment and its reversal. They are left out of the reconciliation.</p>
          <div className="tbl"><table><tbody>{ignored.map((l) => (
            <tr key={l.id}><td className="d">{fmtDate(l.date)}</td><td>{l.description}</td><td className="r"><Amount v={toNum(l.amount)} /></td>
              {edit && <td className="act"><form action={ignoreLine}><input type="hidden" name="lineId" value={l.id} /><input type="hidden" name="ignored" value="0" /><SubmitButton className="ghost sm">Restore</SubmitButton></form></td>}</tr>))}</tbody></table></div>
        </details>
      )}

      {sts.length > 0 && (
        <details className="panel">
          <summary>Imported statements ({sts.length})</summary>
          <div className="tbl"><table><thead><tr><th>File</th><th>Period</th><th className="r">Lines</th><th className="r">Matched</th><th>Imported</th>{edit && <th />}</tr></thead>
            <tbody>{sts.map(({ s, matched: mc }) => (
              <tr key={s.id}><td>{s.filename || "Statement"}</td><td className="d">{fmtDate(s.fromDate)} to {fmtDate(s.toDate)}</td>
                <td className="r">{s.lineCount}{s.skipped ? <span className="hint"> (+{s.skipped} skipped)</span> : null}</td><td className="r">{mc}</td><td className="d">{fmtDate(s.createdAt)}</td>
                {edit && <td className="act"><form action={removeStatement}><input type="hidden" name="statementId" value={s.id} /><ConfirmButton confirmLabel="Remove its lines">Remove</ConfirmButton></form></td>}</tr>))}</tbody></table></div>
        </details>
      )}
    </div>
  );
}
