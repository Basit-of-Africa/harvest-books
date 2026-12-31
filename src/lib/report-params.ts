import { isISODate, todayISO } from "./format";
import type { Compare, ReportParams } from "./reports";
import { fyEnd, fyStart } from "./report-math";

const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;

/** Quick period choices, relative to today in Lagos. Year choices follow the business's financial year. */
export function presets(today = todayISO(), fyStartMonth = 1) {
  const fy = fyStart(today, fyStartMonth), lastFy = fyStart(new Date(Date.UTC(+fy.slice(0, 4), +fy.slice(5, 7) - 1, 0)).toISOString().slice(0, 10), fyStartMonth);
  const cal = fyStartMonth === 1;
  const y = +today.slice(0, 4), m = +today.slice(5, 7);
  const q = Math.floor((m - 1) / 3) * 3 + 1;
  const lm = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  return [
    { id: "month", label: "This month", from: `${y}-${pad(m)}-01`, to: today },
    { id: "last-month", label: "Last month", from: `${lm.y}-${pad(lm.m)}-01`, to: monthEnd(lm.y, lm.m) },
    { id: "quarter", label: "This quarter", from: `${y}-${pad(q)}-01`, to: today },
    { id: "year", label: cal ? "This year" : "This financial year", from: fy, to: today },
    { id: "last-year", label: cal ? "Last year" : "Last financial year", from: lastFy, to: fyEnd(lastFy) },
  ];
}

export function readParams(sp: Record<string, string | undefined>, fyStartMonth = 1): ReportParams {
  const today = todayISO();
  let to = isISODate(sp.to) ? sp.to : today;
  let from = isISODate(sp.from) ? sp.from : fyStart(to, fyStartMonth);
  if (from > to) [from, to] = [to, from];
  const compare: Compare = sp.compare === "previous" || sp.compare === "year" ? sp.compare : "none";
  return { from, to, compare };
}
