/** Integration test: needs DATABASE_URL pointing at a migrated, disposable database. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "../src/db";
import { seedChart } from "../src/lib/accounts";
import { postBookRecord, recordPartyPayment, unpostBookRecord } from "../src/lib/posting";

const skip = !process.env.DATABASE_URL;
// Close the shared pool once every test has run, so the process can exit (an exit inside a test hid the tests after it).
after(async () => { await (globalThis as { __hbPool?: { end(): Promise<void> } }).__hbPool?.end(); });

test("every posting balances and generated rows follow their source", { skip }, async () => {
  const db = getDb();
  const [b] = await db.insert(schema.businesses).values({ name: "Posting test " + Date.now() }).returning();
  await seedChart(db, b.id);
  const balance = async () => {
    const [r] = await db.select({ d: sql<string>`coalesce(sum(${schema.journalLines.debit}),0)`, c: sql<string>`coalesce(sum(${schema.journalLines.credit}),0)` })
      .from(schema.journalLines).innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId)).where(eq(schema.journalEntries.businessId, b.id));
    return [Number(r.d), Number(r.c)];
  };
  try {
    const [sale] = await db.insert(schema.sales).values({ businessId: b.id, date: "2026-03-01", customer: "Blessing Stores", product: "Maize", quantity: 10, unitPrice: 5000, paymentStatus: "Credit" }).returning();
    await postBookRecord(db, b.id, "sales", sale);
    const [party] = await db.select().from(schema.parties).where(eq(schema.parties.sourceId, sale.id));
    assert.equal(party.amount, 50000);
    await recordPartyPayment(db, b.id, party.id, 20000, "2026-03-05", "R1");
    const [after] = await db.select().from(schema.parties).where(eq(schema.parties.id, party.id));
    assert.equal(after.paid, 20000);

    const [p] = await db.insert(schema.purchases).values({ businessId: b.id, date: "2026-03-02", supplier: "Agro Supplies", item: "NPK", quantity: 2, unitCost: 12000, vat: 1800, paymentStatus: "Bank transfer" }).returning();
    await postBookRecord(db, b.id, "purchases", p);
    const cashLines = await db.select().from(schema.cashEntries).where(eq(schema.cashEntries.sourceId, p.id));
    assert.equal(cashLines.length, 1);
    assert.equal(cashLines[0].moneyOut, 25800);

    const [pc] = await db.insert(schema.pettyCash).values({ businessId: b.id, date: "2026-03-03", description: "Top-up and transport", topUp: 10000, amountOut: 3500 }).returning();
    await postBookRecord(db, b.id, "petty", pc);
    const [d, c] = await balance();
    assert.equal(d, c);

    await unpostBookRecord(db, b.id, "purchases", p.id);
    assert.equal((await db.select().from(schema.cashEntries).where(eq(schema.cashEntries.sourceId, p.id))).length, 0);
    const [d2, c2] = await balance();
    assert.equal(d2, c2);
  } finally {
    await db.delete(schema.businesses).where(eq(schema.businesses.id, b.id));
  }
});

test("withholding tax nets the cash, and the lock date closes the period", { skip }, async () => {
  const db = getDb();
  const { LockedPeriodError } = await import("../src/lib/posting");
  const [b] = await db.insert(schema.businesses).values({ name: "Lock test " + Date.now() }).returning();
  await seedChart(db, b.id);
  try {
    const [p] = await db.insert(schema.purchases).values({ businessId: b.id, date: "2026-03-02", supplier: "Haulage Ltd", item: "Haulage", quantity: 1, unitCost: 100000, vat: 7500, paymentStatus: "Bank transfer", whtType: "2%: goods, services or construction" }).returning();
    await postBookRecord(db, b.id, "purchases", p);
    const [cash] = await db.select().from(schema.cashEntries).where(eq(schema.cashEntries.sourceId, p.id));
    assert.equal(cash.moneyOut, 105500, "gross 107,500 less 2,000 WHT");

    await db.update(schema.businesses).set({ lockDate: "2026-03-31" }).where(eq(schema.businesses.id, b.id));
    const [late] = await db.insert(schema.sales).values({ businessId: b.id, date: "2026-03-15", customer: "Late", product: "Maize", quantity: 1, unitPrice: 1000 }).returning();
    await assert.rejects(() => db.transaction((tx) => postBookRecord(tx, b.id, "sales", late)), LockedPeriodError);
    await assert.rejects(() => db.transaction((tx) => unpostBookRecord(tx, b.id, "purchases", p.id)), LockedPeriodError, "can't remove a closed entry");
    const [april] = await db.insert(schema.sales).values({ businessId: b.id, date: "2026-04-02", customer: "On time", product: "Maize", quantity: 1, unitPrice: 1000 }).returning();
    await db.transaction((tx) => postBookRecord(tx, b.id, "sales", april));
    await assert.rejects(() => db.transaction((tx) => postBookRecord(tx, b.id, "sales", { ...april, date: "2026-03-30" })), LockedPeriodError, "can't move an entry into the closed period");
  } finally {
    await db.delete(schema.businesses).where(eq(schema.businesses.id, b.id));
  }
});

test("a closed period blocks invoice signing and bank lines before anything is sent or saved", { skip }, async () => {
  const db = getDb();
  const { saveInvoice, signWithNrs, validateWithNrs, recordSignature } = await import("../src/lib/invoices");
  const { importStatement } = await import("../src/lib/bank");
  const { LockedPeriodError } = await import("../src/lib/posting");
  const [b] = await db.insert(schema.businesses).values({ name: "Lock invoice test " + Date.now() }).returning();
  const [u] = await db.insert(schema.users).values({ email: `lock-${Date.now()}@example.test`, name: "Lock tester", passwordHash: "x" }).returning();
  await seedChart(db, b.id);
  try {
    const customer = { name: "Buyer Ltd", tin: "12345678-0001", email: "", phone: "", street: "1 Road", city: "Ibadan", postalCode: "", country: "NG" };
    const draft = (issueDate: string, number: string) => ({
      kind: "invoice", transactionType: "B2B", number, issueDate, issueTime: "09:00:00", dueDate: null, paymentMeans: "Bank transfer",
      paymentStatus: "PENDING", customer, note: "", refIrn: "", refDate: null,
      lines: [{ name: "Maize", description: "", hsCode: "1005", category: "", quantity: 1, unit: "bag", price: 1000, discount: 0, taxCategory: "STANDARD_VAT" }],
    });
    const id = await saveInvoice(b, u.id, draft("2026-03-10", "T-1"));
    await db.update(schema.businesses).set({ lockDate: "2026-03-31" }).where(eq(schema.businesses.id, b.id));
    await assert.rejects(() => saveInvoice(b, u.id, draft("2026-03-11", "T-2")), LockedPeriodError, "no new draft in a closed month");
    await assert.rejects(() => saveInvoice(b, u.id, draft("2026-04-02", "T-1"), id), LockedPeriodError, "can't edit one out of a closed month either");

    const get = async () => (await db.select().from(schema.invoices).where(eq(schema.invoices.id, id)))[0]!;
    const v = await validateWithNrs(b, await get());
    assert.equal(v.ok, false); assert.match(v.message, /closed/);
    await db.update(schema.invoices).set({ nrsStatus: "validated" }).where(eq(schema.invoices.id, id));
    const s = await signWithNrs(b, await get());
    assert.equal(s.ok, false); assert.match(s.message, /closed/);
    const m = await recordSignature(b, await get(), "CSID", "QR", "2026-03-10");
    assert.equal(m.ok, false);
    assert.equal((await get()).nrsStatus, "validated", "still unsigned");
    const calls = await db.select().from(schema.nrsLogs).where(eq(schema.nrsLogs.invoiceId, id));
    assert.equal(calls.length, 0, "NRS was never called");

    const csv = "Date,Description,Debit,Credit,Balance\n30/03/2026,OLD CHARGE,50.00,,1000.00\n02/04/2026,NEW CHARGE,25.00,,975.00\n";
    const r = await importStatement(b.id, u.id, "mixed.csv", csv, undefined);
    assert.equal(r.added, 1); assert.equal(r.closed, 1);
    const lines = await db.select().from(schema.bankLines).where(eq(schema.bankLines.businessId, b.id));
    assert.deepEqual(lines.map((l) => String(l.date)), ["2026-04-02"]);
    await assert.rejects(() => importStatement(b.id, u.id, "old.csv", "Date,Description,Debit,Credit,Balance\n29/03/2026,OLDER,10.00,,990.00\n", undefined), LockedPeriodError);
  } finally {
    await db.delete(schema.businesses).where(eq(schema.businesses.id, b.id));
    await db.delete(schema.users).where(eq(schema.users.id, u.id));
  }
});
