import "server-only";
import { hasModule } from "@/lib/modules";
import { randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { accountIds } from "../accounts";
import { seal, unseal } from "../crypto";
import { r2, toNum } from "../format";
import { postInvoiceTx, pushPaymentStatus } from "../invoices";
import { postBookRecord, recordPartyPayment, refreshParty } from "../posting";
import { audit, countRecent, ipHash, recordAttempt } from "../security";
import { checkVerified, flutterwave, newReference, PAY_PROVIDERS, paystack, type PayCredentials, type PayProvider, type Verified } from "./providers";

type Business = typeof schema.businesses.$inferSelect;
type Invoice = typeof schema.invoices.$inferSelect;
type Payment = typeof schema.payments.$inferSelect;

const BANK_CHARGES = "6600";
const TOKEN = /^[A-Za-z0-9_-]{32}$/;

export const payLabel = (id: string) => PAY_PROVIDERS.find((p) => p.id === id)?.label ?? id;

export function readPayCredentials(b: Pick<Business, "payCredentials">): PayCredentials {
  if (!b.payCredentials) return {};
  try { return JSON.parse(unseal(b.payCredentials)); } catch { return {}; }
}
export const sealPayCredentials = (c: PayCredentials) => seal(JSON.stringify(c));

function adapter(b: Business): PayProvider | null {
  const c = readPayCredentials(b);
  return b.payProvider === "paystack" ? paystack(c) : b.payProvider === "flutterwave" ? flutterwave(c) : null;
}

/** Links are built from APP_URL, never from the request's Host header, so they can't be pointed elsewhere. */
export function appUrl(): string {
  const u = process.env.APP_URL?.replace(/\/$/, "");
  if (u) return u;
  if (process.env.NODE_ENV !== "production") return "http://localhost:3000";
  throw new Error("APP_URL is not set on this server, so payment links can't be made.");
}
export const payUrl = (token: string) => `${appUrl()}/pay/${token}`;

export const amountDue = (inv: Pick<Invoice, "total" | "amountPaid">) => r2(Math.max(0, toNum(inv.total) - toNum(inv.amountPaid)));

/** Why an invoice can't take online payment, or null if it can. */
export function payBlocker(b: Pick<Business, "payProvider" | "modules">, inv: Pick<Invoice, "kind" | "nrsStatus" | "total" | "amountPaid">): string | null {
  if (!hasModule(b, "payments")) return "Online payments are switched off for this business.";
  if (b.payProvider === "none") return "Online payments are off. Turn them on in setup.";
  if (inv.kind === "credit") return "Credit notes are money you owe, so they don't take payment.";
  if (!["signed", "transmitted"].includes(inv.nrsStatus)) return "Get the invoice signed by NRS first: a payment link can only be shared for a final invoice.";
  if (amountDue(inv) <= 0) return "This invoice is fully paid.";
  return null;
}

export async function enablePayLink(b: Business, inv: Invoice, userId: string | null): Promise<string> {
  const why = payBlocker(b, inv);
  if (why) throw new Error(why);
  if (inv.payToken) return inv.payToken;
  const token = randomBytes(24).toString("base64url"); // 192 bits: can't be guessed or listed
  await db.update(schema.invoices).set({ payToken: token, updatedAt: new Date() }).where(and(eq(schema.invoices.id, inv.id), eq(schema.invoices.businessId, b.id)));
  await audit({ action: "payment.link_created", userId, businessId: b.id, target: inv.id, meta: { number: inv.number } });
  return token;
}

export async function disablePayLink(b: Business, inv: Invoice, userId: string) {
  await db.update(schema.invoices).set({ payToken: null, updatedAt: new Date() }).where(and(eq(schema.invoices.id, inv.id), eq(schema.invoices.businessId, b.id)));
  await audit({ action: "payment.link_disabled", userId, businessId: b.id, target: inv.id, meta: { number: inv.number } });
}

export async function byToken(token: string) {
  if (!TOKEN.test(token)) return null;
  const [row] = await db.select({ inv: schema.invoices, b: schema.businesses }).from(schema.invoices)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.invoices.businessId)).where(eq(schema.invoices.payToken, token)).limit(1);
  return row ?? null;
}

export const PAY_LIMITS = { perIp: 20, perLink: 10, windowMinutes: 15 };

/** The customer pressed Pay: record the attempt, then hand back the provider's checkout page. */
export async function startCheckout(token: string, email: string): Promise<{ url: string } | { error: string }> {
  const ip = await ipHash();
  const [byIp, byLink] = await Promise.all([countRecent(`pay:ip:${ip}`, PAY_LIMITS.windowMinutes), countRecent(`pay:link:${token.slice(0, 32)}`, PAY_LIMITS.windowMinutes)]);
  if (byIp >= PAY_LIMITS.perIp || byLink >= PAY_LIMITS.perLink) return { error: "Too many attempts. Wait a few minutes and try again." };
  await Promise.all([recordAttempt(`pay:ip:${ip}`, true), recordAttempt(`pay:link:${token.slice(0, 32)}`, true)]);
  const row = await byToken(token);
  if (!row) return { error: "This payment link is not valid any more. Ask the business for a new one." };
  const { inv, b } = row;
  const why = payBlocker(b, inv);
  if (why) return { error: amountDue(inv) <= 0 ? "This invoice is already paid. Thank you." : "This invoice can't be paid online right now. Contact the business." };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: "Enter a valid email address for your receipt." };
  const amount = amountDue(inv);
  const reference = newReference(inv.number, randomBytes(9).toString("base64url"));
  const [p] = await db.insert(schema.payments).values({ businessId: b.id, invoiceId: inv.id, provider: b.payProvider, reference, amount, payerEmail: email.toLowerCase() }).returning();
  const back = `${payUrl(token)}/done?ref=${encodeURIComponent(reference)}`;
  if (b.payProvider === "sandbox") return { url: `${payUrl(token)}/test?ref=${encodeURIComponent(reference)}` };
  const a = adapter(b);
  if (!a) return { error: "This invoice can't be paid online right now. Contact the business." };
  const res = await a.initialize({ amount, email, name: inv.customer.name || "Customer", reference, callbackUrl: back, title: b.name, metadata: { invoice: inv.number, payment: p.id } })
    .catch((e: Error) => ({ ok: false as const, error: e.message }));
  if (!res.ok) {
    await db.update(schema.payments).set({ status: "failed", note: res.error.slice(0, 300) }).where(eq(schema.payments.id, p.id));
    console.error("payment initialize failed", b.payProvider, res.error);
    return { error: "The payment service didn't respond. Please try again in a few minutes." };
  }
  return { url: res.url };
}

export type ConfirmResult = { state: "paid" | "pending" | "failed" | "review" | "unknown"; message: string; payment?: Payment };

/** Check a payment with the provider and, if it really went through, put it in the books. Safe to call many times. */
export async function confirm(provider: string, reference: string): Promise<ConfirmResult> {
  const [p] = await db.select().from(schema.payments).where(and(eq(schema.payments.provider, provider), eq(schema.payments.reference, reference))).limit(1);
  if (!p) return { state: "unknown", message: "We couldn't find that payment." };
  if (p.status === "paid") return { state: "paid", message: "Payment received.", payment: p };
  if (p.provider === "sandbox") return { state: p.status === "failed" ? "failed" : "pending", message: p.note || "Waiting for payment.", payment: p };
  const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, p.businessId)).limit(1);
  const a = b && b.payProvider === p.provider ? adapter(b) : b ? (p.provider === "paystack" ? paystack(readPayCredentials(b)) : flutterwave(readPayCredentials(b))) : null;
  if (!a) return { state: "unknown", message: "We couldn't check that payment." };
  const v = await a.verify(reference).catch((e: Error) => ({ error: e.message }));
  if ("error" in v) return { state: "pending", message: "We couldn't reach the payment service to confirm. Refresh in a minute.", payment: p };
  return settle(p, v);
}

/** Apply a provider's verified answer. */
async function settle(p: Payment, v: Verified): Promise<ConfirmResult> {
  const check = checkVerified(v, { reference: p.reference, amount: toNum(p.amount) });
  if (!check.ok) {
    if (v.status === "pending") return { state: "pending", message: "Your payment is still being processed. This page will show it once it's confirmed.", payment: p };
    const state = v.status === "failed" ? "failed" : "review";
    await db.update(schema.payments).set({ status: state, note: check.reason.slice(0, 300), paidAmount: v.status === "paid" ? v.amount : null }).where(and(eq(schema.payments.id, p.id), eq(schema.payments.status, "pending")));
    if (state === "review") await audit({ action: "payment.needs_review", businessId: p.businessId, target: p.invoiceId ?? "", meta: { reference: p.reference, reason: check.reason } });
    return { state, message: state === "failed" ? "The payment didn't go through. You can try again." : "We received a payment that needs checking by the business. They'll be in touch.", payment: p };
  }
  const invoice = await record(p, v);
  if (invoice) await pushPaymentStatus((await db.select().from(schema.businesses).where(eq(schema.businesses.id, p.businessId)))[0], invoice);
  return { state: "paid", message: "Payment received. Thank you.", payment: { ...p, status: "paid" } };
}

/** Post the receipt and the provider's fee, once, under row locks. Returns the updated invoice. */
async function record(p: Payment, v: Verified): Promise<Invoice | null> {
  const out = await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(schema.payments).where(eq(schema.payments.id, p.id)).for("update");
    if (!cur || cur.status === "paid") return null; // already recorded by the webhook or the callback
    const [b] = await tx.select().from(schema.businesses).where(eq(schema.businesses.id, cur.businessId));
    const [inv] = cur.invoiceId ? await tx.select().from(schema.invoices).where(and(eq(schema.invoices.id, cur.invoiceId), eq(schema.invoices.businessId, cur.businessId))).for("update") : [];
    const paidDate = (v.paidAt ?? new Date()).toISOString().slice(0, 10);
    const label = payLabel(cur.provider);
    let note = "";
    if (inv) {
      let [party] = await tx.select().from(schema.parties).where(and(eq(schema.parties.businessId, b.id), eq(schema.parties.sourceType, "invoice"), eq(schema.parties.sourceId, inv.id))).limit(1);
      // A signed invoice paid before anyone posted it: post it now so the receipt has a debtor to settle.
      if (!party && !inv.postedAt && ["signed", "transmitted"].includes(inv.nrsStatus)) party = await postInvoiceTx(tx, b, inv, null);
      if (party) {
        await recordPartyPayment(tx, b.id, party.id, v.amount, paidDate, `${label} ${cur.reference}`.slice(0, 80));
        await refreshParty(tx, b.id, party.id);
      } else {
        await tx.update(schema.invoices).set({ amountPaid: r2(toNum(inv.amountPaid) + v.amount), paymentStatus: toNum(inv.amountPaid) + v.amount >= toNum(inv.total) ? "PAID" : "PARTIAL", updatedAt: new Date() }).where(eq(schema.invoices.id, inv.id));
        note = "Invoice wasn't posted: the receipt is on the invoice only.";
      }
    } else note = "The invoice was deleted before payment: record this receipt by hand.";
    if (v.fee > 0 && inv) {
      const ids = await accountIds(tx, b.id);
      const [c] = await tx.insert(schema.cashEntries).values({
        businessId: b.id, date: paidDate, ref: cur.reference.slice(0, 80), description: `${label} fee on ${inv.number}`,
        moneyIn: 0, moneyOut: r2(v.fee), accountId: ids[BANK_CHARGES],
      }).returning();
      await postBookRecord(tx, b.id, "cash", c);
    }
    await tx.update(schema.payments).set({ status: "paid", paidAmount: v.amount, fee: r2(v.fee), channel: v.channel.slice(0, 40), paidAt: v.paidAt ?? new Date(), recordedAt: new Date(), note }).where(eq(schema.payments.id, cur.id));
    return inv ? (await tx.select().from(schema.invoices).where(eq(schema.invoices.id, inv.id)))[0] : null;
  });
  if (out) await audit({ action: "payment.received", businessId: p.businessId, target: p.invoiceId ?? "", meta: { reference: p.reference, amount: v.amount, provider: p.provider } });
  return out;
}

/** Test mode only: the pretend checkout page reports success or failure. */
export async function simulate(token: string, reference: string, outcome: "paid" | "failed"): Promise<ConfirmResult> {
  const row = await byToken(token);
  if (!row || row.b.payProvider !== "sandbox") return { state: "unknown", message: "Test payments are off." };
  const [p] = await db.select().from(schema.payments).where(and(eq(schema.payments.provider, "sandbox"), eq(schema.payments.reference, reference), eq(schema.payments.invoiceId, row.inv.id))).limit(1);
  if (!p) return { state: "unknown", message: "We couldn't find that payment." };
  if (p.status !== "pending") return confirm("sandbox", reference);
  const amount = toNum(p.amount);
  // Roughly Paystack's local card fee, 1.5% capped at ₦2,000, so test books look like real ones.
  return settle(p, { status: outcome, reference, amount, fee: r2(Math.min(2000, amount * 0.015)), currency: "NGN", channel: "test", paidAt: new Date(), message: outcome === "paid" ? "Approved (test)" : "Declined (test)" });
}

/** A webhook: find the payment it names, check the signature with that business's keys, then confirm with the provider. */
export async function webhook(provider: "paystack" | "flutterwave", raw: string, headers: Headers): Promise<number> {
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return 400; }
  const reference = (provider === "paystack" ? paystack({}) : flutterwave({})).webhookReference(body);
  if (!reference || reference.length > 100) return 200; // events we don't act on are acknowledged and ignored
  const [p] = await db.select({ businessId: schema.payments.businessId }).from(schema.payments).where(and(eq(schema.payments.provider, provider), eq(schema.payments.reference, reference))).limit(1);
  if (!p) return 200; // not ours (or not yet created): nothing to do, and no clue given either way
  const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, p.businessId));
  const creds = readPayCredentials(b);
  if (!(provider === "paystack" ? paystack(creds) : flutterwave(creds)).webhookValid(raw, headers)) return 401;
  const r = await confirm(provider, reference);
  return r.state === "pending" ? 503 : 200; // 5xx asks the provider to retry later
}

export async function invoicePayments(businessId: string, invoiceId: string) {
  return db.select().from(schema.payments).where(and(eq(schema.payments.businessId, businessId), eq(schema.payments.invoiceId, invoiceId))).orderBy(desc(schema.payments.createdAt)).limit(20);
}

