import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { can, requireBusiness } from "@/lib/auth";
import { BOOKS, isBook, type Column, type Field } from "@/lib/books";
import { loadBook } from "@/lib/book-data";
import { GENERATED_CASH } from "@/lib/posting";
import { fmtDate, money, qty, r2, todayISO } from "@/lib/format";
import { Flash } from "@/components/Flash";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import { ListToolbar, Pager, SortTh } from "@/components/ListControls";
import { applyList, isFiltered, listHref, parseListQuery } from "@/lib/list-view";
import { bookFilterLabels, bookListOptions, bookListSpec } from "@/lib/book-list";
import { deleteEntry, depreciateAll, recordPayment, saveEntry, saveOpening } from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ book: string }> }) {
  const { book } = await params;
  return { title: isBook(book) ? BOOKS[book].title : "Book" };
}

const SOURCE_LABEL: Record<string, [string, string]> = {
  sale: ["Sales book", "/books/sales"], purchase: ["Purchases book", "/books/purchases"], payroll: ["Day-rate wages", "/books/payroll"],
  petty: ["Petty cash", "/books/petty"], asset: ["Asset register", "/books/assets"], invoice: ["E-invoice", "/invoices"], party_payment: ["Payment", "/books/parties"],
  payrun_pay: ["Staff payroll", "/payroll"], payrun_remit: ["Staff payroll", "/payroll"], vat_pay: ["VAT return", "/tax"], wht_remit: ["Withholding tax", "/tax"],
};

export default async function BookPage({ params, searchParams }: { params: Promise<{ book: string }>; searchParams: Promise<Record<string, string>> }) {
  const { book } = await params;
  if (!isBook(book)) notFound();
  const sp = await searchParams;
  const ctx = await requireBusiness();
  const def = BOOKS[book];
  const editor = can(ctx.role, "accountant");
  const { rows, accounts } = await loadBook(book, ctx.business);
  const editing = sp.edit ? rows.find((r) => r.id === sp.edit) : undefined;
  const paying = book === "parties" && sp.pay ? rows.find((r) => r.id === sp.pay) : undefined;

  const lock = ctx.business.lockDate ? String(ctx.business.lockDate) : null;
  const closed = (r: Record<string, any>) => !!lock && !!r.date && String(r.date).slice(0, 10) <= lock;
  const locked = (r: Record<string, any>) => closed(r) ||
    (book === "cash" && r.sourceType && ((GENERATED_CASH as readonly string[]).includes(r.sourceType) || String(r.sourceType).startsWith("payrun") || r.sourceType === "vat_pay" || r.sourceType === "wht_remit")) || (book === "parties" && !!r.sourceType) || (book === "sales" && !!r.invoiceId);

  const input = (f: Field) => {
    const id = `f-${f.key}`;
    const v = editing ? editing[f.key] : undefined;
    const cls = `f${f.wide ? " span2" : ""}`;
    if (f.type === "checkbox") return <label key={f.key} className="check" htmlFor={id}><input id={id} name={f.key} type="checkbox" defaultChecked={!!v} />{f.label}</label>;
    if (f.type === "select") return <label key={f.key} className={cls} htmlFor={id}>{f.label}<select id={id} name={f.key} defaultValue={v ?? f.options![0]}>{f.options!.map((o) => <option key={o}>{o}</option>)}</select></label>;
    if (f.type === "account") {
      const opts = accounts.filter((a) => !f.accountTypes || f.accountTypes.includes(a.type as any)).filter((a) => !["1000"].includes(a.code));
      const def = v ?? accounts.find((a) => a.code === f.defaultAccount)?.id ?? "";
      return <label key={f.key} className={cls} htmlFor={id}>{f.label}<select id={id} name={f.key} defaultValue={def}>
        <option value="">Choose automatically</option>{opts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select>{f.hint && <span className="hint">{f.hint}</span>}</label>;
    }
    const type = f.type === "date" ? "date" : f.type === "number" ? "number" : "text";
    const dv = v ?? (f.type === "date" && f.key === "date" ? todayISO() : "");
    return <label key={f.key} className={cls} htmlFor={id}>{f.label}<input id={id} name={f.key} type={type} step={f.type === "number" ? "any" : undefined} inputMode={f.type === "number" ? "decimal" : undefined} required={f.required} defaultValue={dv === 0 && !editing ? "" : (dv as any)} />{f.hint && <span className="hint">{f.hint}</span>}</label>;
  };

  const tdClass = (r: Record<string, any>, c: Column) =>
    c.kind === "date" ? "d" : c.kind === "money" ? `r${Number(r[c.key]) < 0 ? " neg" : ""}` : c.kind === "qty" ? "r" : "";
  const content = (r: Record<string, any>, c: Column, first: boolean): React.ReactNode => {
    const v = r[c.key];
    if (c.kind === "date") return fmtDate(v);
    if (c.kind === "money") return v === null || v === undefined || (v === 0 && ["moneyIn", "moneyOut", "topUp", "amountOut", "vat"].includes(c.key)) ? "" : money(v);
    if (c.kind === "qty") return v === 0 && ["qtyIn", "qtyOut"].includes(c.key) ? "" : qty(v);
    if (c.key === "status") return <span className={`chip dot ${v === "Settled" ? "ok" : v === "Overdue" ? "bad" : v === "Credit" ? "stamp" : "warn"}`}>{v}</span>;
    if (c.key === "kind") return <span className={`chip ${v === "Debtor" ? "ledger" : "stamp"}`}>{v}</span>;
    const src = r.sourceType ? SOURCE_LABEL[r.sourceType] : r.invoiceId ? SOURCE_LABEL.invoice : null;
    return <>{v}{first && r.example && <> <span className="chip">Example</span></>}{first && src && <> <Link className="chip stamp" href={r.invoiceId ? `/invoices/${r.invoiceId}` : r.sourceType === "invoice" ? `/invoices/${r.sourceId}` : String(r.sourceType).startsWith("payrun") ? `/payroll/${String(r.sourceId).split(":")[0]}` : r.sourceType === "wht_remit" ? `/tax?period=${r.sourceId}` : src[1]}>{src[0]}</Link></>}</>;
  };
  const actions = (r: Record<string, any>) => <>
    {book === "parties" && r.outstanding > 0 && <Link className="btn ghost" href={`/books/parties?pay=${r.id}#pay`}>{r.kind === "Debtor" ? "Receive" : "Pay"}</Link>}
    {!locked(r) && !(book === "cash" && r.sourceType === "party_payment") && <Link className="btn ghost" href={`/books/${book}?edit=${r.id}#entry`}>Edit</Link>}
    {!locked(r) && <form action={deleteEntry}><input type="hidden" name="book" value={book} /><input type="hidden" name="id" value={r.id} /><ConfirmButton>Delete</ConfirmButton></form>}
  </>;
  const base = `/books/${book}`;
  const spec = bookListSpec(book);
  const lq = parseListQuery(sp, spec);
  // The search form sends every field, filled or not: tidy those into a short, shareable link.
  if (Object.values(sp).some((v) => v === "")) redirect(listHref(base, lq, spec, { page: lq.page }));
  const res = applyList(rows, lq, bookListOptions(book));
  const filtered = isFiltered(lq);
  const exportQs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && ["q", "from", "to", "sort", "dir", ...Object.keys(spec.filters ?? {})].includes(k))).toString();
  const textCol = def.columns.findIndex((c) => !c.kind);
  const last = rows.at(-1);

  return (
    <div className="wrap">
      <div className="head">
        <div className="titles"><h1>{def.title}</h1><p className="lede">{def.blurb}</p></div>
        <div className="row"><a className="btn" href={`/books/${book}/export${exportQs ? `?${exportQs}` : ""}`}>{filtered ? "Export these rows" : "Export CSV"}</a>
          {book === "assets" && editor && <form action={depreciateAll}><SubmitButton className="" pendingLabel="Posting…">Post depreciation to today</SubmitButton></form>}</div>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {lock && <p className="note">The books are closed up to {fmtDate(lock)}. Entries dated on or before then can&apos;t be added, changed or deleted.</p>}

      {def.opening && editor && (
        <form className="panel row" action={saveOpening} style={{ alignItems: "flex-end" }}>
          <input type="hidden" name="book" value={book} />
          <label className="f" htmlFor="opening" style={{ flex: "1 1 200px" }}>{def.opening.label}<input id="opening" name="value" type="number" step="any" defaultValue={ctx.business[def.opening.key]} /></label>
          {book === "cash" && <label className="f" htmlFor="opening-date" style={{ flex: "1 1 160px" }}>As at<input id="opening-date" name="date" type="date" defaultValue={ctx.business.cashOpeningDate ?? ""} /></label>}
          <SubmitButton className="" pendingLabel="Saving…">Save balance</SubmitButton>
        </form>
      )}

      {paying && editor && (
        <form className="panel" action={recordPayment} id="pay">
          <div className="panel-h"><h2>{paying.kind === "Debtor" ? `Record money received from ${paying.name}` : `Record payment to ${paying.name}`}</h2><Link className="btn ghost" href={`/books/${book}`}>Cancel</Link></div>
          <input type="hidden" name="partyId" value={paying.id} />
          <div className="grid g3">
            <label className="f" htmlFor="p-amt">Amount (₦)<input id="p-amt" name="amount" type="number" step="any" defaultValue={r2(paying.amount - paying.paid)} required /><span className="hint">Outstanding {money(paying.outstanding)}</span></label>
            <label className="f" htmlFor="p-date">Date<input id="p-date" name="date" type="date" defaultValue={todayISO()} required /></label>
            <label className="f" htmlFor="p-ref">Ref / receipt no<input id="p-ref" name="ref" /></label>
          </div>
          <div className="row end" style={{ marginTop: 12 }}><SubmitButton pendingLabel="Recording…">Record payment</SubmitButton></div>
        </form>
      )}

      {editor && !paying && (
        <form className="panel" action={saveEntry} id="entry" key={editing?.id ?? "new"}>
          <div className="panel-h"><h2>{editing ? `Edit ${def.singular}` : `New ${def.singular}`}</h2>{editing && <Link className="btn ghost" href={`/books/${book}`}>Cancel</Link>}</div>
          <input type="hidden" name="book" value={book} />
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div className="grid gauto">{def.fields.map(input)}</div>
          <div className="row end" style={{ marginTop: 14 }}><SubmitButton pendingLabel="Saving…">{editing ? "Save changes" : "Add entry"}</SubmitButton></div>
        </form>
      )}

      <div className="panel flush">
        {!rows.length ? (
          <div className="empty"><b>No entries yet</b><span>{editor ? `Add your first ${def.singular} with the form above.` : "Entries will appear here once your team adds them."}</span></div>
        ) : (<>
          <ListToolbar base={base} q={lq} spec={spec} filters={bookFilterLabels(book)} total={res.total} all={rows.length} noun={["entry", "entries"]} searchLabel={`Search the ${def.title.toLowerCase()}`} />
          {!res.total ? (
            <div className="empty"><b>Nothing matches</b><span>Try other words or a wider date range.</span></div>
          ) : (<>
          <div className="tbl desk-only sticky-head"><table className="data">
            <caption className="sr-only">{def.title}{filtered ? ", filtered" : ""}, page {res.page} of {res.pages}</caption>
            <thead><tr>{def.columns.map((c) => <SortTh key={c.key} base={base} q={lq} spec={spec} k={c.key} label={c.label} className={c.kind === "money" || c.kind === "qty" ? "r" : ""} />)}{editor && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {res.items.map((r) => (
                <tr key={r.id} className={r.example ? "ex" : ""}>
                  {def.columns.map((c, i) => <td key={c.key} className={tdClass(r, c)}>{content(r, c, i === textCol)}</td>)}
                  {editor && <td className="act">{actions(r)}</td>}
                </tr>
              ))}
              {book !== "inventory" && (
                <tr className="total">
                  {def.columns.map((c, i) => {
                    if (i === 0) return <td key={c.key}>{filtered ? "Total of matches" : res.pages > 1 ? "Total, all pages" : "Total"}</td>;
                    if (c.key === "balance" && last && !filtered) return <td key={c.key} className="r">{money(last.balance)}</td>;
                    if (c.total) return <td key={c.key} className="r">{money(res.filtered.reduce((s, r) => s + Number(r[c.key] ?? 0), 0))}</td>;
                    return <td key={c.key} />;
                  })}
                  {editor && <td />}
                </tr>
              )}
            </tbody>
          </table></div>
          <ul className="cardlist rows mob-only" aria-label={def.title}>
            {res.items.map((r) => (
              <li key={r.id} className={r.example ? "ex" : ""}>
                <div className="cl-top"><b>{content(r, def.columns[textCol] ?? def.columns[0], true)}</b><span className="muted small">{fmtDate(r.date)}</span></div>
                <dl className="cl-dl">
                  {def.columns.filter((c, i) => i !== textCol && c.key !== "date").map((c) => {
                    const node = content(r, c, false);
                    return node === "" || node === null || node === undefined ? null : <div key={c.key}><dt>{c.label}</dt><dd className={tdClass(r, c)}>{node}</dd></div>;
                  })}
                </dl>
                {editor && <div className="cl-acts">{actions(r)}</div>}
              </li>
            ))}
          </ul>
          <Pager base={base} q={lq} spec={spec} res={res} />
          </>)}
        </>)}
      </div>
    </div>
  );
}
