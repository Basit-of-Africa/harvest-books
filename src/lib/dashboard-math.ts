import { daysBetween, previousPeriod } from "./report-math";

/** The period a dashboard figure is compared with, or null when there is nothing fair to compare. */
export function comparisonPeriod(preset: string, from: string, to: string): { from: string; to: string; label: string } | null {
  if (!from || !to || from > to) return null;
  if (preset === "ytd") {
    const back = (s: string) => {
      const [y, m, d] = s.split("-").map(Number);
      // 29 February has no twin last year: use 28 February.
      return `${y - 1}-${String(m).padStart(2, "0")}-${String(m === 2 && d === 29 ? 28 : d).padStart(2, "0")}`;
    };
    return { from: back(from), to: back(to), label: "vs same period last year" };
  }
  const p = previousPeriod(from, to);
  const label = preset === "month" ? "vs last month" : preset === "last" ? "vs the month before" : `vs previous ${daysBetween(from, to) + 1} days`;
  return { ...p, label };
}

export type Trend = { dir: "up" | "down" | "flat"; pct: number | null; tone: "good" | "bad" | "neutral" };

/**
 * Direction and size of a change. pct is null when the earlier figure was zero or changed sign,
 * where a percentage would mislead. upIsGood decides the colour: for costs a rise is bad.
 */
export function trend(current: number, previous: number, upIsGood = true): Trend {
  const diff = Math.round((current - previous) * 100) / 100;
  if (diff === 0) return { dir: "flat", pct: 0, tone: "neutral" };
  const dir = diff > 0 ? "up" : "down";
  const pct = previous === 0 || Math.sign(previous) !== Math.sign(current) && current !== 0 ? null : Math.round((diff / Math.abs(previous)) * 1000) / 10;
  const good = (dir === "up") === upIsGood;
  return { dir, pct, tone: good ? "good" : "bad" };
}

/** Whole days an unpaid amount is past its due date (0 when not yet due). */
export function daysOverdue(dueISO: string, todayISO: string): number {
  return Math.max(0, daysBetween(dueISO, todayISO));
}
