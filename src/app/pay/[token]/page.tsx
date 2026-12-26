import { notFound } from "next/navigation";
import { CreditCard } from "lucide-react";
import { Flash } from "@/components/Flash";
import { fmtDate, money } from "@/lib/format";
import { KIND_LABEL } from "@/lib/nrs/core";
import { amountDue, byToken, payBlocker, payLabel } from "@/lib/payments/service";
import { PayShell } from "../PayShell";
import { payNow } from "../actions";

export const metadata = { title: "Pay invoice", robots: { index: false, follow: false } };

export default async function PayPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const sp = await searchParams;
  const row = await byToken(token);
  if (!row) notFound();
  const { inv, b } = row;
  const due = amountDue(inv);
  const blocked = payBlocker(b, inv);
  return (
    <PayShell b={b}>
      <h1>{KIND_LABEL[inv.kind]} {inv.number}</h1>
      <Flash err={sp.err} />
      <dl className="kv">
        <dt>Issued</dt><dd>{fmtDate(inv.issueDate)}</dd>
        {inv.dueDate && <><dt>Due</dt><dd>{fmtDate(inv.dueDate)}</dd></>}
        <dt>Invoice total</dt><dd>{money(inv.total)}</dd>
        {inv.amountPaid > 0 && <><dt>Already paid</dt><dd>{money(inv.amountPaid)}</dd></>}
        <div className="sep" />
        <dt className="strong">Amount to pay</dt><dd className="pay-due">{money(due)}</dd>
      </dl>
      {due <= 0 ? (
        <p className="flash ok">This invoice is fully paid. Thank you.</p>
      ) : blocked ? (
        <p className="note warn">This invoice can&apos;t be paid online right now. Please contact {b.name}{b.email ? <> at <a href={`mailto:${b.email}`}>{b.email}</a></> : null}.</p>
      ) : (
        <form action={payNow} className="grid" style={{ gap: 14 }}>
          <input type="hidden" name="token" value={token} />
          <label className="f" htmlFor="email">Email for your receipt<input id="email" name="email" type="email" autoComplete="email" required maxLength={254} /></label>
          <button className="primary" type="submit"><CreditCard aria-hidden="true" />Pay {money(due)}</button>
          <p className="small muted">
            {b.payProvider === "sandbox" ? "Test mode: no money will be taken." : <>You&apos;ll pay on {payLabel(b.payProvider)}&apos;s secure page by card, bank transfer or USSD. {b.name} never sees your card details.</>}
          </p>
        </form>
      )}
    </PayShell>
  );
}
