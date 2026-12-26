import { createHmac, timingSafeEqual } from "node:crypto";

/* Payment gateway adapters. Pure apart from `fetch`, which tests replace. Amounts in and out are naira. */

export type PayCredentials = { secretKey?: string; webhookHash?: string };
export type Fetch = typeof fetch;

export type Checkout = { amount: number; email: string; name: string; reference: string; callbackUrl: string; title: string; metadata: Record<string, string> };
export type Verified = {
  /** paid: money taken; failed: declined or abandoned; pending: not finished yet */
  status: "paid" | "failed" | "pending";
  reference: string; amount: number; fee: number; currency: string; channel: string; paidAt: Date | null; message: string;
};
export type InitResult = { ok: true; url: string } | { ok: false; error: string };

export interface PayProvider {
  id: "paystack" | "flutterwave";
  initialize(c: Checkout): Promise<InitResult>;
  verify(reference: string): Promise<Verified | { error: string }>;
  /** Checks that a webhook really came from the provider, before its body is trusted at all. */
  webhookValid(rawBody: string, headers: Headers): boolean;
  /** The payment reference a webhook refers to, or "" for events we don't act on. */
  webhookReference(body: unknown): string;
}

export const PAY_PROVIDERS = [
  { id: "none", label: "Off", description: "No payment links. Customers pay by transfer to the bank details on your invoices." },
  { id: "sandbox", label: "Test mode", description: "Try payment links with simulated payments. No money moves." },
  { id: "paystack", label: "Paystack", description: "Card, bank transfer, USSD and Opay. Needs your Paystack secret key." },
  { id: "flutterwave", label: "Flutterwave", description: "Card, bank transfer, USSD and mobile money. Needs your Flutterwave secret key and secret hash." },
] as const;
export type PayProviderId = (typeof PAY_PROVIDERS)[number]["id"];

/** "bank_transfer" → "Bank transfer" */
export const channelLabel = (c: string) => (c ? c.replace(/[_-]+/g, " ").replace(/^\w/, (x) => x.toUpperCase()) : "");

export const toKobo = (naira: number) => Math.round(naira * 100);
export const fromKobo = (kobo: unknown) => Math.round(Number(kobo) || 0) / 100;

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function call(f: Fetch, url: string, secret: string, init: { method: "GET" | "POST"; body?: unknown }) {
  const res = await f(url, {
    method: init.method,
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", accept: "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
    cache: "no-store",
  });
  let json: any = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, json };
}

const date = (s: unknown) => { const d = new Date(String(s ?? "")); return isNaN(d.getTime()) ? null : d; };

export function paystack(creds: PayCredentials, f: Fetch = fetch, base = process.env.PAYSTACK_API_BASE || "https://api.paystack.co"): PayProvider {
  const secret = creds.secretKey ?? "";
  return {
    id: "paystack",
    async initialize(c) {
      if (!secret) return { ok: false, error: "Paystack is not set up: add the secret key in setup." };
      const r = await call(f, `${base}/transaction/initialize`, secret, { method: "POST", body: {
        email: c.email, amount: String(toKobo(c.amount)), currency: "NGN", reference: c.reference, callback_url: c.callbackUrl,
        metadata: { ...c.metadata, custom_fields: [{ display_name: "Invoice", variable_name: "invoice", value: c.metadata.invoice ?? "" }] },
      } });
      const url = r.json?.data?.authorization_url;
      if (r.status >= 300 || !r.json?.status || typeof url !== "string" || !url.startsWith("https://")) return { ok: false, error: r.json?.message || `Paystack answered ${r.status}.` };
      return { ok: true, url };
    },
    async verify(reference) {
      if (!secret) return { error: "Paystack is not set up." };
      const r = await call(f, `${base}/transaction/verify/${encodeURIComponent(reference)}`, secret, { method: "GET" });
      const d = r.json?.data;
      if (r.status >= 300 || !r.json?.status || !d) return { error: r.json?.message || `Paystack answered ${r.status}.` };
      const st = String(d.status);
      return {
        status: st === "success" ? "paid" : ["failed", "abandoned", "reversed"].includes(st) ? "failed" : "pending",
        reference: String(d.reference ?? ""), amount: fromKobo(d.amount), fee: fromKobo(d.fees), currency: String(d.currency ?? ""),
        channel: String(d.channel ?? ""), paidAt: date(d.paid_at ?? d.paidAt), message: String(d.gateway_response ?? st),
      };
    },
    webhookValid(raw, headers) {
      const sig = headers.get("x-paystack-signature") ?? "";
      if (!secret || !/^[0-9a-f]{128}$/i.test(sig)) return false;
      return safeEqual(createHmac("sha512", secret).update(raw).digest("hex"), sig.toLowerCase());
    },
    webhookReference(body: any) {
      return body?.event === "charge.success" && typeof body?.data?.reference === "string" ? body.data.reference : "";
    },
  };
}

export function flutterwave(creds: PayCredentials, f: Fetch = fetch, base = process.env.FLUTTERWAVE_API_BASE || "https://api.flutterwave.com"): PayProvider {
  const secret = creds.secretKey ?? "";
  return {
    id: "flutterwave",
    async initialize(c) {
      if (!secret) return { ok: false, error: "Flutterwave is not set up: add the secret key in setup." };
      const r = await call(f, `${base}/v3/payments`, secret, { method: "POST", body: {
        tx_ref: c.reference, amount: c.amount.toFixed(2), currency: "NGN", redirect_url: c.callbackUrl,
        customer: { email: c.email, name: c.name }, meta: c.metadata, customizations: { title: c.title },
      } });
      const url = r.json?.data?.link;
      if (r.status >= 300 || r.json?.status !== "success" || typeof url !== "string" || !url.startsWith("https://")) return { ok: false, error: r.json?.message || `Flutterwave answered ${r.status}.` };
      return { ok: true, url };
    },
    async verify(reference) {
      if (!secret) return { error: "Flutterwave is not set up." };
      const r = await call(f, `${base}/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`, secret, { method: "GET" });
      const d = r.json?.data;
      if (r.status >= 300 || r.json?.status !== "success" || !d) return { error: r.json?.message || `Flutterwave answered ${r.status}.` };
      const st = String(d.status);
      return {
        status: st === "successful" ? "paid" : st === "failed" || st === "cancelled" ? "failed" : "pending",
        reference: String(d.tx_ref ?? ""), amount: Number(d.amount) || 0, fee: Number(d.app_fee) || 0, currency: String(d.currency ?? ""),
        channel: String(d.payment_type ?? ""), paidAt: date(d.created_at), message: String(d.processor_response ?? st),
      };
    },
    webhookValid(_raw, headers) {
      const h = creds.webhookHash ?? "";
      return !!h && safeEqual(headers.get("verif-hash") ?? "", h);
    },
    webhookReference(body: any) {
      const ev = body?.event ?? body?.["event.type"];
      const ref = body?.data?.tx_ref ?? body?.txRef;
      return (ev === "charge.completed" || ev === "CARD_TRANSACTION" || ev === "BANK_TRANSFER_TRANSACTION") && typeof ref === "string" ? ref : "";
    },
  };
}

/**
 * Whether a provider's confirmation matches what was asked for. The reference, currency and amount
 * are all checked: a webhook or callback for a smaller amount must never mark an invoice paid.
 */
export function checkVerified(v: Verified, expect: { reference: string; amount: number }): { ok: true } | { ok: false; reason: string } {
  if (v.status !== "paid") return { ok: false, reason: v.status === "failed" ? `Payment failed: ${v.message}` : "Payment not finished yet." };
  if (v.reference !== expect.reference) return { ok: false, reason: "The provider returned a different payment reference." };
  if (v.currency !== "NGN") return { ok: false, reason: `Paid in ${v.currency || "an unknown currency"}, not naira.` };
  const naira = (n: number) => "₦" + n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (toKobo(v.amount) < toKobo(expect.amount)) return { ok: false, reason: `Paid ${naira(v.amount)}, less than the ${naira(expect.amount)} asked for.` };
  return { ok: true };
}

/** A reference unique to one checkout attempt: readable invoice number plus 12 random characters. */
export function newReference(invoiceNumber: string, random: string): string {
  return `FT-${invoiceNumber.replace(/[^A-Za-z0-9]/g, "").slice(0, 20)}-${random}`;
}
