import { test } from "node:test";
import assert from "node:assert/strict";
import { detectMapping, lineKeys, parseAmount, parseCsv, parseDate, parseStatement } from "../src/lib/bank-csv";
import { reconcile, scorePair, suggestMatches } from "../src/lib/bank-match";

test("dates are read day first, in the formats Nigerian banks use", () => {
  assert.equal(parseDate("12/01/2026"), "2026-01-12");
  assert.equal(parseDate("05-03-2026"), "2026-03-05");
  assert.equal(parseDate("12-Jan-2026"), "2026-01-12");
  assert.equal(parseDate("12-JAN-26"), "2026-01-12");
  assert.equal(parseDate("12 January 2026"), "2026-01-12");
  assert.equal(parseDate("2026-01-12"), "2026-01-12");
  assert.equal(parseDate("2026-01-12T09:30:00"), "2026-01-12");
  assert.equal(parseDate("12/01/2026 14:05:33"), "2026-01-12");
  assert.equal(parseDate("Jan 12, 2026"), "2026-01-12");
  assert.equal(parseDate("31/02/2026"), null);
  assert.equal(parseDate("Opening Balance"), null);
});

test("amounts handle naira signs, commas, brackets and DR/CR", () => {
  assert.equal(parseAmount("₦1,234.50"), 1234.5);
  assert.equal(parseAmount("NGN 25,000"), 25000);
  assert.equal(parseAmount("(500.00)"), -500);
  assert.equal(parseAmount("1,200.00 DR"), -1200);
  assert.equal(parseAmount("1,200.00 CR"), 1200);
  assert.equal(parseAmount("-300"), -300);
  assert.equal(parseAmount(""), 0);
  assert.equal(parseAmount("-"), 0);
  assert.equal(parseAmount("abc"), null);
});

test("CSV handles quotes, embedded commas and semicolon files", () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\n'), [["a", "b, c", 'say "hi"'], ["1", "2", "3"]]);
  assert.deepEqual(parseCsv("x;y\n1;2"), [["x", "y"], ["1", "2"]]);
});

const GTB = `Account Name,DEMO AGRO FARMS
Account Number,0123456789
Period,01-Jan-2026 to 31-Jan-2026

Trans. Date,Value. Date,Reference,Debits,Credits,Balance,Originating Branch,Remarks
02-Jan-2026,02-Jan-2026,FT2601,,"150,000.00","650,000.00",Osogbo,TRF FROM ALABA FOODS LTD
05-Jan-2026,05-Jan-2026,CHQ0042,"40,000.00",,"610,000.00",Osogbo,CHQ 0042 AGRO INPUTS
31-Jan-2026,31-Jan-2026,,52.50,,"609,947.50",Head Office,SMS ALERT CHARGES
,,,,,"609,947.50",,Closing Balance`;

test("GTBank-style statement: header found below account details, debit and credit columns", () => {
  const r = parseStatement(GTB);
  assert.equal(r.mapping.headerRow, 3); // blank lines are dropped
  assert.deepEqual(r.lines.map((l) => [l.date, l.amount, l.balance, l.reference]), [
    ["2026-01-02", 150000, 650000, "FT2601"], ["2026-01-05", -40000, 610000, "CHQ0042"], ["2026-01-31", -52.5, 609947.5, ""],
  ]);
  assert.equal(r.lines[0]!.description, "TRF FROM ALABA FOODS LTD");
  assert.deepEqual(r.errors, []);
});

test("Moniepoint-style statement: one amount column with a DR/CR type, newest first", () => {
  const text = `Date,Narration,Type,Amount,Balance\n2026-02-03 10:00,POS purchase fuel,DR,"5,000.00","95,000.00"\n2026-02-01 09:00,Transfer from Ade,CR,"100,000.00","100,000.00"`;
  const r = parseStatement(text);
  assert.equal(r.mapping.drcr, 2);
  assert.deepEqual(r.lines.map((l) => l.amount), [-5000, 100000]);
});

test("Access-style headers map to the right columns", () => {
  const m = detectMapping(parseCsv("Posted Date,Value Date,Description,Debit,Credit,Balance\n01/02/2026,01/02/2026,x,1,,1"));
  assert.deepEqual([m.date, m.description, m.debit, m.credit, m.balance, m.amount], [0, 2, 3, 4, 5, -1]);
});

test("the same transaction in overlapping statements has the same key; true duplicates stay distinct", () => {
  const a = parseStatement(GTB).lines, b = parseStatement(GTB).lines;
  assert.deepEqual(lineKeys(a), lineKeys(b));
  const dup = [{ ...a[2]! }, { ...a[2]! }];
  const k = lineKeys(dup);
  assert.notEqual(k[0], k[1]);
});

const L = (id: string, date: string, amount: number, description = "", reference = "") => ({ id, date, amount, description, reference });

test("matching needs the same amount within 14 days and prefers nearer dates and shared words", () => {
  assert.equal(scorePair(L("l", "2026-01-10", 500), L("e", "2026-01-10", 499)), null);
  assert.equal(scorePair(L("l", "2026-01-30", 500), L("e", "2026-01-10", 500)), null);
  const near = scorePair(L("l", "2026-01-10", 500, "TRF FROM ALABA FOODS"), L("e", "2026-01-09", 500, "Payment from Alaba Foods"))!;
  const far = scorePair(L("l", "2026-01-10", 500, "TRF FROM ALABA FOODS"), L("e", "2026-01-03", 500, "Sale to Ojo"))!;
  assert.ok(near.score > far.score);
});

test("suggestions are one-to-one, and only clear pairs are confident", () => {
  const lines = [L("b1", "2026-01-02", 150000, "TRF FROM ALABA FOODS LTD"), L("b2", "2026-01-05", -40000, "CHQ 0042"), L("b3", "2026-01-06", -40000, "CHQ 0043")];
  const book = [L("c1", "2026-01-01", 150000, "Payment from Alaba Foods"), L("c2", "2026-01-04", -40000, "Agro inputs", "0042"), L("c3", "2026-01-06", -40000, "Seed")];
  const s = suggestMatches(lines, book);
  const pair = Object.fromEntries(s.map((x) => [x.lineId, x.entryId]));
  assert.deepEqual(pair, { b1: "c1", b2: "c2", b3: "c3" });
  assert.equal(s.find((x) => x.lineId === "b1")!.confident, true, "unique and a day apart");
  assert.equal(s.find((x) => x.lineId === "b2")!.confident, true, "cheque number matches");
  assert.equal(s.find((x) => x.lineId === "b3")!.confident, false, "two lines of the same amount compete");
});

test("reconciliation adds deposits in transit, deducts unpresented payments and unrecorded items", () => {
  // Books: 600,000. Bank: 609,947.50. A 30,000 deposit hasn't cleared, a 40,000 cheque hasn't been presented,
  // and 52.50 of SMS charges isn't in the books yet.
  const r = reconcile({ statementBalance: 609947.5, bookBalance: 600000, uncleared: [{ amount: 30000 }, { amount: -40000 }], unrecorded: [{ amount: -52.5 }] });
  assert.equal(r.depositsInTransit, 30000);
  assert.equal(r.unpresentedPayments, 40000);
  assert.equal(r.unrecorded, -52.5);
  assert.equal(r.adjusted, 600000);
  assert.equal(r.difference, 0);
  assert.equal(r.balanced, false, "not complete while a statement line is unrecorded");
  const done = reconcile({ statementBalance: 609947.5, bookBalance: 599947.5, uncleared: [{ amount: 30000 }, { amount: -40000 }], unrecorded: [] });
  assert.equal(done.balanced, true);
});
