import { daysBetween } from "./report-math";
import { fmtDate } from "./format";

/** The steps a business can choose, in days from the due date. */
export const REMINDER_DAYS = [-7, -3, 0, 3, 7, 14, 30, 60] as const;
export const DEFAULT_REMINDER_DAYS = [-3, 0, 7, 30];
/** Never send a customer two reminders for the same invoice this close together. */
export const MIN_GAP_DAYS = 2;
/** Give up on a step after this many failed sends. */
export const MAX_FAILURES = 3;

export function dayLabel(d: number): string {
  if (d === 0) return "On the due date";
  const n = Math.abs(d);
  return `${n} day${n === 1 ? "" : "s"} ${d < 0 ? "before" : "after"}`;
}

export function addDaysISO(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export type History = { day: number | null; status: string; sentOn: string }[];

/**
 * Which scheduled step to send today, if any. Only the latest step that has come due is considered,
 * so a business turning reminders on for an old invoice sends one email, not a backlog of them.
 */
export function stepToSend(dueDate: string, today: string, days: number[], history: History): number | null {
  const due = [...days].sort((a, b) => a - b).filter((d) => addDaysISO(dueDate, d) <= today);
  if (!due.length) return null;
  const step = due[due.length - 1];
  if (history.some((h) => h.day === step && (h.status === "sent" || h.status === "sending"))) return null;
  if (history.filter((h) => h.day === step && h.status === "failed").length >= MAX_FAILURES) return null;
  if (history.some((h) => h.status === "sent" && daysBetween(h.sentOn, today) < MIN_GAP_DAYS)) return null;
  return step;
}

/** The next scheduled step still to come, for showing on the invoice. */
export function nextStep(dueDate: string, today: string, days: number[], history: History): { day: number; on: string } | null {
  const now = stepToSend(dueDate, today, days, history);
  if (now !== null) return { day: now, on: today };
  const later = [...days].sort((a, b) => a - b).find((d) => addDaysISO(dueDate, d) > today && !history.some((h) => h.day === d && h.status === "sent"));
  return later === undefined ? null : { day: later, on: addDaysISO(dueDate, later) };
}

export type ReminderInput = {
  business: { name: string; bankDetails: string; email: string; phone: string };
  invoice: { number: string; kindLabel: string; customerName: string; dueDate: string; total: number; amountPaid: number; irn: string };
  due: number;
  today: string;
  payLink?: string;
};

const ngn = (n: number) => "NGN " + n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Plain-text reminder. The tone firms up as the invoice gets later, but stays polite. */
export function reminderEmail(r: ReminderInput): { subject: string; text: string } {
  const late = daysBetween(r.invoice.dueDate, r.today);
  const what = `${r.invoice.kindLabel.toLowerCase()} ${r.invoice.number}`;
  const subject = late < 0 ? `Reminder: ${r.invoice.kindLabel} ${r.invoice.number} is due on ${fmtDate(r.invoice.dueDate)}`
    : late === 0 ? `${r.invoice.kindLabel} ${r.invoice.number} is due today`
    : late < 14 ? `${r.invoice.kindLabel} ${r.invoice.number} is ${late} day${late === 1 ? "" : "s"} overdue`
    : `Overdue: ${r.invoice.kindLabel} ${r.invoice.number}, ${late} days past due`;
  const opening = late < 0 ? `This is a friendly reminder that ${what} is due on ${fmtDate(r.invoice.dueDate)}.`
    : late === 0 ? `This is a friendly reminder that ${what} is due today.`
    : late < 14 ? `Our records show that ${what} was due on ${fmtDate(r.invoice.dueDate)} and is still unpaid.`
    : `${what[0].toUpperCase()}${what.slice(1)} was due on ${fmtDate(r.invoice.dueDate)}, ${late} days ago, and is still unpaid. Please pay it now, or reply to let us know when you will.`;
  const lines = [
    `Hello${r.invoice.customerName ? ` ${r.invoice.customerName}` : ""},`, "", opening, "",
    `Amount due: ${ngn(r.due)}`,
    r.invoice.amountPaid > 0 ? `(Invoice total ${ngn(r.invoice.total)}, of which ${ngn(r.invoice.amountPaid)} is already paid.)` : "",
    r.invoice.irn ? `NRS Invoice Reference Number: ${r.invoice.irn}` : "",
    "",
    ...(r.payLink ? ["Pay online by card, bank transfer or USSD:", r.payLink, ""] : []),
    ...(r.business.bankDetails ? [r.payLink ? "Or pay by bank transfer to:" : "Please pay by bank transfer to:", r.business.bankDetails, ""] : []),
    "If you have already paid, thank you. Please reply with your payment reference so we can match it.",
    "", "Kind regards,", r.business.name, [r.business.phone, r.business.email].filter(Boolean).join(" · "),
  ];
  return { subject, text: lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n").trim() };
}
