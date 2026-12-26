import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { db, schema } from "@/db";
import { money } from "@/lib/format";
import { byToken, confirm } from "@/lib/payments/service";
import { countRecent, recordAttempt } from "@/lib/security";
import { PayShell } from "../../PayShell";

export const metadata = { title: "Payment", robots: { index: false, follow: false } };

/** Where the provider sends the customer back. The browser's word is never taken: we ask the provider directly. */
export default async function PayDone({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const { ref = "" } = await searchParams;
  const row = await byToken(token);
  if (!row) notFound();
  const [p] = await db.select().from(schema.payments).where(and(eq(schema.payments.invoiceId, row.inv.id), eq(schema.payments.reference, ref.slice(0, 100)))).limit(1);
  if (!p) notFound();
  // Each check calls the provider: cap how often one payment can be re-checked from this page.
  const key = `pay:verify:${p.id}`;
  const busy = p.status === "pending" && (await countRecent(key, 15)) >= 40;
  if (p.status === "pending" && !busy) await recordAttempt(key, true);
  const r = busy ? { state: "pending" as const, message: "Still waiting for the payment service. Check back shortly." } : await confirm(p.provider, p.reference);
  const Icon = r.state === "paid" ? CheckCircle2 : r.state === "failed" ? XCircle : Clock;
  return (
    <PayShell b={row.b}>
      {r.state === "pending" && <meta httpEquiv="refresh" content="6" />}
      <div className={`pay-result ${r.state}`} role="status">
        <Icon aria-hidden="true" />
        <h1>{r.state === "paid" ? "Payment received" : r.state === "failed" ? "Payment not completed" : r.state === "review" ? "Payment being checked" : "Confirming your payment…"}</h1>
        <p>{r.message}</p>
      </div>
      <dl className="kv">
        <dt>Invoice</dt><dd>{row.inv.number}</dd>
        <dt>Amount</dt><dd>{money(p.amount)}</dd>
        <dt>Reference</dt><dd className="mono-s">{p.reference}</dd>
      </dl>
      {r.state === "paid" && <p className="small muted">Keep the reference for your records. {row.b.name} has been notified.</p>}
      {r.state === "failed" && <Link className="btn primary" href={`/pay/${token}`}>Try again</Link>}
    </PayShell>
  );
}
