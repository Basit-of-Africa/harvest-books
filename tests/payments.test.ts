import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { checkVerified, flutterwave, fromKobo, newReference, paystack, toKobo, type Fetch } from "../src/lib/payments/providers";

/** A fake network: records requests and answers with the given JSON. */
function fake(answer: (url: string, body: any) => [number, unknown]) {
  const calls: { url: string; method: string; auth: string; body: any }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method: String(init.method), auth: String((init.headers as any).authorization), body });
    const [status, json] = answer(url, body);
    return new Response(JSON.stringify(json), { status });
  }) as unknown as Fetch;
  return { f, calls };
}
const checkout = { amount: 744000, email: "buyer@example.com", name: "Ibadan Feed Mills", reference: "FT-INV0001-abc", callbackUrl: "https://app.example/pay/t/done", title: "Demo Farms", metadata: { invoice: "INV0001" } };

test("kobo conversion avoids float drift", () => {
  assert.equal(toKobo(1234.565), 123457);
  assert.equal(toKobo(0.1 + 0.2), 30);
  assert.equal(fromKobo("74400000"), 744000);
  assert.equal(newReference("INV/0001 a", "x1y2"), "FT-INV0001a-x1y2");
});

test("Paystack: initialize sends kobo and returns the checkout URL", async () => {
  const { f, calls } = fake(() => [200, { status: true, data: { authorization_url: "https://checkout.paystack.com/abc" } }]);
  const r = await paystack({ secretKey: "sk_test_1" }, f, "https://ps").initialize(checkout);
  assert.deepEqual(r, { ok: true, url: "https://checkout.paystack.com/abc" });
  assert.equal(calls[0].url, "https://ps/transaction/initialize");
  assert.equal(calls[0].auth, "Bearer sk_test_1");
  assert.equal(calls[0].body.amount, "74400000");
  assert.equal(calls[0].body.currency, "NGN");
});

test("Paystack: refuses a non-https checkout URL and reports errors", async () => {
  const bad = fake(() => [200, { status: true, data: { authorization_url: "javascript:alert(1)" } }]);
  assert.equal((await paystack({ secretKey: "k" }, bad.f, "https://ps").initialize(checkout)).ok, false);
  const err = fake(() => [401, { status: false, message: "Invalid key" }]);
  assert.deepEqual(await paystack({ secretKey: "k" }, err.f, "https://ps").initialize(checkout), { ok: false, error: "Invalid key" });
  assert.equal((await paystack({}, err.f).initialize(checkout)).ok, false, "no key, no request");
  assert.equal(err.calls.length, 1);
});

test("Paystack: verify maps the transaction", async () => {
  const { f, calls } = fake(() => [200, { status: true, data: { status: "success", reference: "FT-INV0001-abc", amount: 74400000, fees: 200000, currency: "NGN", channel: "card", paid_at: "2026-12-26T10:00:00Z", gateway_response: "Successful" } }]);
  const v = await paystack({ secretKey: "k" }, f, "https://ps").verify("FT-INV0001-abc");
  assert.equal(calls[0].url, "https://ps/transaction/verify/FT-INV0001-abc");
  assert.deepEqual(v, { status: "paid", reference: "FT-INV0001-abc", amount: 744000, fee: 2000, currency: "NGN", channel: "card", paidAt: new Date("2026-12-26T10:00:00Z"), message: "Successful" });
});

test("Paystack: webhook signature", () => {
  const p = paystack({ secretKey: "sk_live_secret" });
  const raw = JSON.stringify({ event: "charge.success", data: { reference: "FT-1" } });
  const good = createHmac("sha512", "sk_live_secret").update(raw).digest("hex");
  assert.ok(p.webhookValid(raw, new Headers({ "x-paystack-signature": good })));
  assert.ok(!p.webhookValid(raw + " ", new Headers({ "x-paystack-signature": good })), "body changed");
  assert.ok(!p.webhookValid(raw, new Headers({ "x-paystack-signature": "0".repeat(128) })));
  assert.ok(!p.webhookValid(raw, new Headers()));
  assert.equal(p.webhookReference(JSON.parse(raw)), "FT-1");
  assert.equal(p.webhookReference({ event: "transfer.success", data: { reference: "FT-1" } }), "", "other events ignored");
});

test("Flutterwave: initialize, verify and webhook hash", async () => {
  const init = fake(() => [200, { status: "success", data: { link: "https://checkout.flutterwave.com/v3/hosted/pay/x" } }]);
  assert.deepEqual(await flutterwave({ secretKey: "FLWSECK-1" }, init.f, "https://fw").initialize(checkout), { ok: true, url: "https://checkout.flutterwave.com/v3/hosted/pay/x" });
  assert.equal(init.calls[0].body.amount, "744000.00");
  assert.equal(init.calls[0].body.tx_ref, "FT-INV0001-abc");
  const ver = fake(() => [200, { status: "success", data: { status: "successful", tx_ref: "FT-INV0001-abc", amount: 744000, app_fee: 10416, currency: "NGN", payment_type: "bank_transfer", created_at: "2026-12-26T10:00:00Z" } }]);
  const v = await flutterwave({ secretKey: "k" }, ver.f, "https://fw").verify("FT-INV0001-abc");
  assert.equal(ver.calls[0].url, "https://fw/v3/transactions/verify_by_reference?tx_ref=FT-INV0001-abc");
  assert.equal((v as any).status, "paid");
  assert.equal((v as any).fee, 10416);
  const p = flutterwave({ secretKey: "k", webhookHash: "my-hash" });
  assert.ok(p.webhookValid("{}", new Headers({ "verif-hash": "my-hash" })));
  assert.ok(!p.webhookValid("{}", new Headers({ "verif-hash": "my-hasH" })));
  assert.ok(!flutterwave({ secretKey: "k" }).webhookValid("{}", new Headers({ "verif-hash": "" })), "no hash saved, nothing accepted");
  assert.equal(p.webhookReference({ event: "charge.completed", data: { tx_ref: "FT-2" } }), "FT-2");
});

test("confirmation must match reference, currency and amount", () => {
  const v = { status: "paid" as const, reference: "R1", amount: 1000, fee: 15, currency: "NGN", channel: "card", paidAt: null, message: "" };
  assert.deepEqual(checkVerified(v, { reference: "R1", amount: 1000 }), { ok: true });
  assert.equal(checkVerified({ ...v, amount: 999.99 }, { reference: "R1", amount: 1000 }).ok, false);
  assert.equal(checkVerified({ ...v, currency: "USD" }, { reference: "R1", amount: 1000 }).ok, false);
  assert.equal(checkVerified({ ...v, reference: "R2" }, { reference: "R1", amount: 1000 }).ok, false);
  assert.equal(checkVerified({ ...v, status: "pending" }, { reference: "R1", amount: 1000 }).ok, false);
  assert.equal(checkVerified({ ...v, amount: 1200 }, { reference: "R1", amount: 1000 }).ok, true, "overpayment is still payment");
});
