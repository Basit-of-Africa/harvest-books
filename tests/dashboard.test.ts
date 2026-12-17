import { test } from "node:test";
import assert from "node:assert/strict";
import { comparisonPeriod, daysOverdue, trend } from "../src/lib/dashboard-math";

test("comparison periods", () => {
  assert.deepEqual(comparisonPeriod("month", "2026-12-01", "2026-12-31"), { from: "2026-11-01", to: "2026-11-30", label: "vs last month" });
  assert.deepEqual(comparisonPeriod("last", "2026-11-01", "2026-11-30"), { from: "2026-10-01", to: "2026-10-31", label: "vs the month before" });
  assert.deepEqual(comparisonPeriod("ytd", "2026-01-01", "2026-12-17"), { from: "2025-01-01", to: "2025-12-17", label: "vs same period last year" });
  assert.deepEqual(comparisonPeriod("ytd", "2028-01-01", "2028-02-29"), { from: "2027-01-01", to: "2027-02-28", label: "vs same period last year" });
  assert.deepEqual(comparisonPeriod("custom", "2026-03-10", "2026-03-19"), { from: "2026-02-28", to: "2026-03-09", label: "vs previous 10 days" });
  assert.equal(comparisonPeriod("all", "", ""), null);
  assert.equal(comparisonPeriod("custom", "2026-03-10", ""), null);
  assert.equal(comparisonPeriod("custom", "2026-03-10", "2026-03-01"), null);
});

test("trend direction, size and tone", () => {
  assert.deepEqual(trend(112.5, 100), { dir: "up", pct: 12.5, tone: "good" });
  assert.deepEqual(trend(80, 100), { dir: "down", pct: -20, tone: "bad" });
  assert.deepEqual(trend(120, 100, false), { dir: "up", pct: 20, tone: "bad" });
  assert.deepEqual(trend(100, 100), { dir: "flat", pct: 0, tone: "neutral" });
  assert.equal(trend(50, 0).pct, null, "no percentage from zero");
  assert.equal(trend(50, -20).pct, null, "no percentage across a sign change");
  assert.deepEqual(trend(-30, -20), { dir: "down", pct: -50, tone: "bad" }, "a bigger loss is a fall");
  assert.deepEqual(trend(0, 40), { dir: "down", pct: -100, tone: "bad" });
});

test("days overdue", () => {
  assert.equal(daysOverdue("2026-12-01", "2026-12-17"), 16);
  assert.equal(daysOverdue("2026-12-20", "2026-12-17"), 0);
});
