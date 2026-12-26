import Link from "next/link";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, requireBusiness } from "@/lib/auth";
import { fmtDate, money } from "@/lib/format";
import { KIND_LABEL, NRS_STATUS_LABEL, PAY_LABEL } from "@/lib/nrs/core";
import { PROVIDERS } from "@/lib/nrs/providers";
import { Flash } from "@/components/Flash";
import { NRS_CHIP, PAY_CHIP } from "@/lib/ui";
import { ListToolbar, Pager, SortTh } from "@/components/ListControls";
import { applyList, isFiltered, listHref, parseListQuery, type ListSpec } from "@/lib/list-view";

const SPEC: ListSpec = {
  sortable: ["number", "kind", "customer", "issueDate", "dueDate", "total", "nrsStatus", "paymentStatus"],
  defaultSort: "issueDate", defaultDir: "desc",
  filters: { kind: Object.keys(KIND_LABEL), nrs: Object.keys(NRS_STATUS_LABEL), pay: Object.keys(PAY_LABEL) },
};
const opt = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));

export const metadata = { title: "E-invoices" };

export default async function Invoices({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  const sp = await searchParams;
  const rows = await db.select().from(schema.invoices).where(eq(schema.invoices.businessId, ctx.business.id)).orderBy(desc(schema.invoices.issueDate), desc(schema.invoices.number));
  const provider = PROVIDERS.find((p) => p.id === ctx.business.nrsProvider);
  const lq = parseListQuery(sp, SPEC);
  // The search form sends every field, filled or not: tidy those into a short, shareable link.
  if (Object.values(sp).some((v) => v === "")) redirect(listHref("/invoices", lq, SPEC, { page: lq.page }));
  const signed = (i: (typeof rows)[number]) => (i.kind === "credit" ? -1 : 1) * i.total;
  const res = applyList(rows, lq, {
    text: (i) => [i.number, i.customer.name, i.customer.tin, i.irn, KIND_LABEL[i.kind], NRS_STATUS_LABEL[i.nrsStatus], PAY_LABEL[i.paymentStatus], i.issueDate, fmtDate(i.issueDate), String(i.total)].filter(Boolean).join(" "),
    date: (i) => i.issueDate,
    filter: (i, k, v) => (k === "kind" ? i.kind : k === "nrs" ? i.nrsStatus : i.paymentStatus) === v,
    value: (i, k) => (k === "customer" ? i.customer.name : k === "total" ? signed(i) : k === "nrsStatus" ? NRS_STATUS_LABEL[i.nrsStatus] : k === "paymentStatus" ? PAY_LABEL[i.paymentStatus] : k === "kind" ? KIND_LABEL[i.kind] : (i as any)[k]),
  });
  const th = (k: string, label: string, className?: string) => <SortTh base="/invoices" q={lq} spec={SPEC} k={k} label={label} className={className} />;
  const nrsChip = (i: (typeof rows)[number]) => <><span className={`chip dot ${NRS_CHIP[i.nrsStatus]}`}>{NRS_STATUS_LABEL[i.nrsStatus]}</span>{i.nrsSimulated && <> <span className="chip bad">Sandbox</span></>}</>;
  const payChip = (i: (typeof rows)[number]) => <span className={`chip dot ${PAY_CHIP[i.paymentStatus]}`}>{PAY_LABEL[i.paymentStatus]}</span>;
  return (
    <div className="wrap">
      <div className="head">
        <div className="titles"><h1>E-invoices</h1>
          <p className="lede">Invoices in the NRS e-invoicing format. Each one is validated, gets an IRN, is signed through your NRS connection and carries the NRS QR code.</p></div>
        {can(ctx.role, "accountant") && <Link className="btn primary" href="/invoices/new">New invoice</Link>}
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      <p className={`note${ctx.business.nrsProvider === "sandbox" ? " warn" : ""}`}>
        NRS connection: <b>{provider?.label}</b>. {ctx.business.nrsProvider === "sandbox" ? "Signatures are simulated and not valid for tax. Connect your live NRS or APP credentials in setup." : "Invoices are validated and signed live."}{" "}
        <Link href="/settings#nrs">Change connection</Link>
      </p>
      <div className="panel flush">
        {!rows.length ? (
          <div className="empty"><b>No e-invoices yet</b><span>Create your first invoice. Finish business setup first so it passes NRS validation.</span>
            {can(ctx.role, "accountant") && <Link className="btn primary" href="/invoices/new">New invoice</Link>}</div>
        ) : (<>
          <ListToolbar base="/invoices" q={lq} spec={SPEC} total={res.total} all={rows.length} noun={["invoice", "invoices"]} searchLabel="Search invoices"
            filters={[{ name: "kind", label: "Type", options: opt(KIND_LABEL) }, { name: "nrs", label: "NRS status", options: opt(NRS_STATUS_LABEL) }, { name: "pay", label: "Payment", options: opt(PAY_LABEL) }]} />
          {!res.total ? <div className="empty"><b>Nothing matches</b><span>Try another number or customer name, or clear the filters.</span></div> : <>
          <div className="tbl desk-only sticky-head"><table className="data">
            <caption className="sr-only">E-invoices{isFiltered(lq) ? ", filtered" : ""}, page {res.page} of {res.pages}</caption>
            <thead><tr>{th("number", "Number")}{th("kind", "Type")}{th("customer", "Customer")}{th("issueDate", "Issued")}{th("dueDate", "Due")}{th("total", "Total", "r")}{th("nrsStatus", "NRS status")}{th("paymentStatus", "Payment")}</tr></thead>
            <tbody>{res.items.map((i) => (
              <tr key={i.id}>
                <td><Link className="rowlink" href={`/invoices/${i.id}`}>{i.number}</Link>{i.example && <> <span className="chip">Example</span></>}</td>
                <td>{KIND_LABEL[i.kind]}</td><td>{i.customer.name}</td><td className="d">{fmtDate(i.issueDate)}</td><td className="d">{fmtDate(i.dueDate)}</td>
                <td className="r">{money(signed(i))}</td>
                <td>{nrsChip(i)}</td>
                <td>{payChip(i)}</td>
              </tr>))}</tbody>
          </table></div>
          <ul className="cardlist rows mob-only" aria-label="E-invoices">
            {res.items.map((i) => (
              <li key={i.id}>
                <div className="cl-top"><Link className="rowlink" href={`/invoices/${i.id}`}>{i.number}</Link><span className="amt">{money(signed(i))}</span></div>
                <div className="muted small">{i.customer.name} · {KIND_LABEL[i.kind]}{i.example && " · Example"}</div>
                <dl className="cl-dl">
                  <div><dt>Issued</dt><dd>{fmtDate(i.issueDate)}</dd></div>
                  <div><dt>Due</dt><dd>{fmtDate(i.dueDate) || "—"}</dd></div>
                  <div><dt>NRS status</dt><dd>{nrsChip(i)}</dd></div>
                  <div><dt>Payment</dt><dd>{payChip(i)}</dd></div>
                </dl>
              </li>))}
          </ul>
          <Pager base="/invoices" q={lq} spec={SPEC} res={res} />
          </>}
        </>        )}
      </div>
    </div>
  );
}
