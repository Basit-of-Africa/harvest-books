import test from "node:test";
import assert from "node:assert/strict";
import { dueDate21, monthBounds, nextMonth, prevMonth, vatPosition, whtAmount, whtRate, WHT_DEDUCTED_OPTIONS, WHT_SUFFERED_OPTIONS, isMonth } from "../src/lib/tax-math";

test("WHT rates come from the option text", () => {
  assert.equal(whtRate("None"), 0);
  assert.equal(whtRate(WHT_DEDUCTED_OPTIONS[1]), 2);
  assert.equal(whtRate(WHT_DEDUCTED_OPTIONS[3]), 10);
  assert.equal(whtRate(WHT_DEDUCTED_OPTIONS[6]), 20);
  assert.equal(whtRate(WHT_SUFFERED_OPTIONS[2]), 5);
  assert.equal(whtRate(""), 0);
  assert.equal(whtRate("99% nonsense"), 0, "absurd rates are ignored");
  assert.equal(whtRate(null), 0);
});

test("WHT is charged on the amount before VAT", () => {
  assert.equal(whtAmount(1_000_000, WHT_DEDUCTED_OPTIONS[1]), 20_000);
  assert.equal(whtAmount(4_800_000, WHT_DEDUCTED_OPTIONS[3]), 480_000);
  assert.equal(whtAmount(333.33, WHT_DEDUCTED_OPTIONS[2]), 16.67);
  assert.equal(whtAmount(-50, WHT_DEDUCTED_OPTIONS[1]), 0);
});

test("month helpers and the 21st due date", () => {
  assert.deepEqual(monthBounds("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
  assert.equal(prevMonth("2026-01"), "2025-12");
  assert.equal(nextMonth("2026-12"), "2027-01");
  assert.equal(dueDate21("2026-12"), "2027-01-21");
  assert.ok(isMonth("2026-07") && !isMonth("2026-13") && !isMonth("26-07"));
});

test("VAT position carries credits forward", () => {
  assert.deepEqual(vatPosition(375_000, 150_000, 0), { output: 375_000, input: 150_000, creditBroughtForward: 0, payable: 225_000, creditCarriedForward: 0 });
  const a = vatPosition(100_000, 160_000, 0);
  assert.equal(a.payable, 0); assert.equal(a.creditCarriedForward, 60_000);
  const b = vatPosition(100_000, 10_000, a.creditCarriedForward);
  assert.equal(b.payable, 30_000); assert.equal(b.creditCarriedForward, 0);
  const c = vatPosition(0, 0, 0);
  assert.equal(c.payable, 0, "a nil return still files, with nothing to pay");
});
