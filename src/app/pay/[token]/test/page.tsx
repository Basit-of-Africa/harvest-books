import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { money } from "@/lib/format";
import { byToken } from "@/lib/payments/service";
import { PayShell } from "../../PayShell";
import { testOutcome } from "../../actions";

export const metadata = { title: "Test checkout", robots: { index: false, follow: false } };

/** Stands in for the provider's checkout page while the business is in test mode. */
export default async function TestCheckout({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const { ref = "" } = await searchParams;
  const row = await byToken(token);
  if (!row || row.b.payProvider !== "sandbox") notFound();
  const [p] = await db.select().from(schema.payments).where(and(eq(schema.payments.invoiceId, row.inv.id), eq(schema.payments.reference, ref.slice(0, 100)))).limit(1);
  if (!p) notFound();
  return (
    <PayShell b={row.b}>
      <h1>Test checkout</h1>
      <p className="note warn">Test mode. No card is charged and no money moves. Choose what the payment provider would report.</p>
      <p>Paying <b>{money(p.amount)}</b> for {row.inv.number}.</p>
      <form action={testOutcome} className="row" style={{ gap: 10 }}>
        <input type="hidden" name="token" value={token} /><input type="hidden" name="ref" value={p.reference} />
        <button className="primary" name="outcome" value="paid" type="submit">Payment succeeds</button>
        <button name="outcome" value="failed" type="submit">Payment is declined</button>
      </form>
    </PayShell>
  );
}
