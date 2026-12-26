import { isISODate, todayISO } from "./format";
import type { Compare, ReportParams } from "./reports";

const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;

/** Quick period choices, relative to today in Lagos. */
export function presets(today = todayISO()) {
  const y = +today.slice(0, 4), m = +today.slice(5, 7);
  const q = Math.floor((m - 1) / 3) * 3 + 1;
  const lm = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  return [
    { id: "month", label: "This month", from: `${y}-${pad(m)}-01`, to: today },
    { id: "last-month", label: "Last month", from: `${lm.y}-${pad(lm.m)}-01`, to: monthEnd(lm.y, lm.m) },
    { id: "quarter", label: "This quarter", from: `${y}-${pad(q)}-01`, to: today },
    { id: "year", label: "This year", from: `${y}-01-01`, to: today },
    { id: "last-year", label: "Last year", from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
  ];
}

export function readParams(sp: Record<string, string | undefined>): ReportParams {
  const today = todayISO();
  let to = isISODate(sp.to) ? sp.to : today;
  let from = isISODate(sp.from) ? sp.from : `${to.slice(0, 4)}-01-01`;
  if (from > to) [from, to] = [to, from];
  const compare: Compare = sp.compare === "previous" || sp.compare === "year" ? sp.compare : "none";
  return { from, to, compare };
}
