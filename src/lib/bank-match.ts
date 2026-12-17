/**
 * Matching bank statement lines to cash book entries, and the bank reconciliation statement.
 * Pure functions so they can be unit-tested.
 */
import { r2 } from "./format";
import { daysBetween } from "./report-math";

export type BankLineLite = { id: string; date: string; amount: number; description: string; reference: string };
/** A cash book entry as a signed amount: money in positive, money out negative. */
export type BookEntryLite = { id: string; date: string; amount: number; description: string; reference: string };
export type Suggestion = { lineId: string; entryId: string; score: number; days: number; confident: boolean };

/** How far apart the statement and cash book dates may be (cheques and transfers take days to clear). */
export const MATCH_WINDOW_DAYS = 14;

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w)));
const STOP = new Set(["the", "and", "for", "from", "with", "trf", "transfer", "payment", "pmt", "nip", "pos", "web", "ref", "via", "ltd", "limited", "nig", "nigeria", "sale", "purchase"]);

/** Score one pairing: same amount is required; nearer dates and shared words or references score higher. */
export function scorePair(l: BankLineLite, e: BookEntryLite): { score: number; days: number } | null {
  if (r2(l.amount) !== r2(e.amount)) return null;
  const days = Math.abs(daysBetween(e.date, l.date));
  if (days > MATCH_WINDOW_DAYS) return null;
  let score = 60 - days * 3;
  const lw = words(l.description + " " + l.reference), ew = words(e.description + " " + e.reference);
  let shared = 0;
  for (const w of ew) if (lw.has(w)) shared++;
  score += Math.min(shared, 3) * 8;
  const ref = e.reference.trim().toLowerCase();
  if (ref.length >= 4 && (l.reference.toLowerCase().includes(ref) || l.description.toLowerCase().includes(ref))) score += 25;
  return { score, days };
}

/**
 * Suggests one cash book entry for each bank line, one-to-one, best scores first.
 * A suggestion is "confident" when the pair has no rival on either side and the dates are within 3 days,
 * or when a shared reference makes it clear. Confident suggestions can be accepted in bulk.
 */
export function suggestMatches(lines: BankLineLite[], entries: BookEntryLite[]): Suggestion[] {
  const pairs: { l: BankLineLite; e: BookEntryLite; score: number; days: number }[] = [];
  const byLine = new Map<string, number>(), byEntry = new Map<string, number>();
  for (const l of lines) for (const e of entries) {
    const s = scorePair(l, e);
    if (!s) continue;
    pairs.push({ l, e, ...s });
    byLine.set(l.id, (byLine.get(l.id) ?? 0) + 1);
    byEntry.set(e.id, (byEntry.get(e.id) ?? 0) + 1);
  }
  pairs.sort((a, b) => b.score - a.score || a.days - b.days || a.l.date.localeCompare(b.l.date));
  const usedL = new Set<string>(), usedE = new Set<string>();
  const out: Suggestion[] = [];
  for (const p of pairs) {
    if (usedL.has(p.l.id) || usedE.has(p.e.id)) continue;
    usedL.add(p.l.id); usedE.add(p.e.id);
    const unique = byLine.get(p.l.id) === 1 && byEntry.get(p.e.id) === 1;
    out.push({ lineId: p.l.id, entryId: p.e.id, score: p.score, days: p.days, confident: (unique && p.days <= 3) || p.score >= 80 });
  }
  return out;
}

/* ---------- reconciliation statement ---------- */

export type RecInput = {
  /** Balance on the bank statement at the date. */
  statementBalance: number;
  /** Cash at bank in the ledger at the date. */
  bookBalance: number;
  /** Cash book entries up to the date that are not yet on the statement (unmatched, or matched to a later statement line). */
  uncleared: { amount: number }[];
  /** Statement lines up to the date that are not in the cash book yet (excluding ignored ones). */
  unrecorded: { amount: number }[];
};

/**
 * The classic reconciliation:
 *   balance per bank statement
 *   + deposits in transit (in the books, not yet on the statement)
 *   − unpresented payments (in the books, not yet on the statement)
 *   − statement items not yet in the books
 *   = balance per cash book
 */
export function reconcile(x: RecInput) {
  const depositsInTransit = r2(x.uncleared.filter((u) => u.amount > 0).reduce((s, u) => s + u.amount, 0));
  const unpresentedPayments = r2(-x.uncleared.filter((u) => u.amount < 0).reduce((s, u) => s + u.amount, 0));
  const unrecorded = r2(x.unrecorded.reduce((s, u) => s + u.amount, 0));
  const adjusted = r2(x.statementBalance + depositsInTransit - unpresentedPayments - unrecorded);
  const difference = r2(x.bookBalance - adjusted);
  return { depositsInTransit, unpresentedPayments, unrecorded, adjusted, difference, balanced: difference === 0 && unrecorded === 0 && x.unrecorded.length === 0 };
}
