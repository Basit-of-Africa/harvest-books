/**
 * Reads bank statement CSV files. Nigerian banks export different layouts (GTBank, Access, Zenith,
 * First Bank, UBA, Moniepoint, OPay and others), so columns are detected from the header names and can be
 * corrected by hand. Pure code with no server imports: the browser uses it for the preview and the
 * server runs it again on the same text before anything is saved.
 */

export type Mapping = {
  date: number; description: number; reference: number;
  /** Either separate debit and credit columns, or one signed amount column. */
  debit: number; credit: number; amount: number;
  balance: number;
  /** Column holding DR/CR when amounts are unsigned in a single column. */
  drcr: number;
  headerRow: number;
};
export type ParsedLine = { date: string; description: string; reference: string; amount: number; balance: number | null; seq: number };
export type ParseResult = { lines: ParsedLine[]; errors: { row: number; message: string }[]; mapping: Mapping; header: string[]; rows: string[][] };

export const MAX_CSV_BYTES = 900_000;
export const MAX_LINES = 5000;

/* ---------- CSV ---------- */

/** RFC 4180 CSV with quoted fields; the delimiter (comma, semicolon or tab) is detected from the first lines. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const sample = src.split(/\r?\n/).slice(0, 10).join("\n");
  const count = (c: string) => sample.split(c).length;
  const delim = [",", ";", "\t"].sort((a, b) => count(b) - count(a))[0]!;
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell.trim() === "") { q = true; cell = ""; }
    else if (ch === delim) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell.trim()); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

/* ---------- values ---------- */

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, "0");
function valid(y: number, m: number, d: number) {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** Dates as Nigerian banks write them. Numeric dates are read day first (12/01/2026 is 12 January). */
export function parseDate(s: string): string | null {
  const t = s.trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*[AP]M)?$/i, "").replace(/T.*$/, "");
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!);
  m = t.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})$/);
  if (m) return valid(+m[3]!, +m[2]!, +m[1]!);
  m = t.match(/^(\d{1,2})[-/ ]?([A-Za-z]{3,9})[-/ ,]+(\d{2,4})$/);
  if (m) { const mo = MONTHS[m[2]!.toLowerCase().slice(0, m[2]!.toLowerCase().startsWith("sept") ? 4 : 3)]; return mo ? valid(+m[3]!, mo, +m[1]!) : null; }
  m = t.match(/^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/);
  if (m) { const mo = MONTHS[m[1]!.toLowerCase().slice(0, 3)]; return mo ? valid(+m[3]!, mo, +m[2]!) : null; }
  return null;
}

/** "₦1,234.50", "NGN 1 234.50", "(500.00)", "1,200.00 DR", "-300" → number. Blank or "-" → 0. */
export function parseAmount(s: string): number | null {
  let t = s.trim();
  if (!t || t === "-" || t === "--") return 0;
  let sign = 1;
  if (/\bdr\.?$/i.test(t)) { sign = -1; t = t.replace(/\bdr\.?$/i, ""); }
  else if (/\bcr\.?$/i.test(t)) t = t.replace(/\bcr\.?$/i, "");
  if (/^\(.*\)$/.test(t)) { sign = -sign; t = t.slice(1, -1); }
  t = t.replace(/₦|NGN|N(?=[\d\s])/gi, "").replace(/[,\s]/g, "");
  if (t.endsWith("-")) { sign = -sign; t = t.slice(0, -1); }
  if (!/^[-+]?\d+(\.\d+)?$/.test(t)) return null;
  return Math.round(sign * Number(t) * 100) / 100;
}

/* ---------- column detection ---------- */

const RULES: [keyof Omit<Mapping, "headerRow">, RegExp][] = [
  // First, so "Debit/Credit" isn't taken for the debit column.
  ["drcr", /^(type|dr\s*\/\s*cr|cr\s*\/\s*dr|debit\s*\/\s*credit|txn\s*type|direction)$/i],
  ["date", /^(trans(action)?\.?\s*date|txn\s*date|posted\s*date|date\s*posted|post\s*date|booking\s*date|date)$/i],
  ["description", /(narration|description|remarks?|details|particulars|transaction\s*details|memo)/i],
  ["reference", /(reference|ref\.?(\s*no)?|cheque|chq|document|session\s*id)/i],
  ["debit", /(debit|withdrawals?|money\s*out|paid\s*out|^dr$|outflow)/i],
  ["credit", /(credit|lodgements?|deposits?|money\s*in|paid\s*in|^cr$|inflow)/i],
  ["amount", /^(amount|amount\s*\(?ngn\)?|transaction\s*amount|value)$/i],
  ["balance", /(balance|running\s*bal)/i],
];

const EMPTY: Mapping = { date: -1, description: -1, reference: -1, debit: -1, credit: -1, amount: -1, balance: -1, drcr: -1, headerRow: -1 };

/** Finds the header row (banks often put account details above it) and guesses each column. */
export function detectMapping(rows: string[][]): Mapping {
  let best: Mapping = { ...EMPTY }, bestScore = 0;
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const m: Mapping = { ...EMPTY, headerRow: r };
    rows[r]!.forEach((cell, i) => {
      const h = cell.replace(/[_*]/g, " ").replace(/\s+/g, " ").trim();
      if (!h || h.length > 40) return;
      for (const [k, re] of RULES) {
        if (m[k] !== -1) continue;
        // "Value date" is a second date column; prefer the transaction date but take it if nothing else.
        if (k === "date" && /value/i.test(h)) continue;
        if (re.test(h)) { m[k] = i; break; }
      }
      if (m.date === -1 && /value\s*date/i.test(h)) m.date = i;
    });
    const score = (m.date >= 0 ? 2 : 0) + (m.description >= 0 ? 1 : 0) + (m.debit >= 0 && m.credit >= 0 ? 2 : m.amount >= 0 ? 2 : 0) + (m.balance >= 0 ? 1 : 0);
    if (score > bestScore) { best = m; bestScore = score; }
  }
  return best;
}

export function mappingProblem(m: Mapping): string | null {
  if (m.headerRow < 0) return "Could not find the header row. Check the file is a bank statement exported as CSV.";
  if (m.date < 0) return "Choose the column that holds the transaction date.";
  if (!(m.debit >= 0 && m.credit >= 0) && m.amount < 0) return "Choose either the debit and credit columns, or one amount column.";
  return null;
}

/* ---------- lines ---------- */

/** Turns rows into statement lines using a mapping. Rows that aren't transactions (totals, blanks, footers) are skipped quietly. */
export function toLines(rows: string[][], m: Mapping): { lines: ParsedLine[]; errors: { row: number; message: string }[] } {
  const lines: ParsedLine[] = [], errors: { row: number; message: string }[] = [];
  const at = (r: string[], i: number) => (i >= 0 ? r[i] ?? "" : "");
  for (let i = m.headerRow + 1; i < rows.length; i++) {
    const r = rows[i]!;
    const rawDate = at(r, m.date);
    const date = parseDate(rawDate);
    const description = at(r, m.description).replace(/\s+/g, " ").slice(0, 300);
    if (!date) {
      // Opening/closing balance rows and footers have no date; only flag rows that look like transactions.
      if (rawDate && /\d/.test(rawDate) && !/balance|total/i.test(r.join(" "))) errors.push({ row: i + 1, message: `Unreadable date "${rawDate.slice(0, 30)}"` });
      continue;
    }
    if (/^(opening|closing|brought forward|b\/f|c\/f)\b/i.test(description)) continue;
    let amount: number | null;
    if (m.debit >= 0 && m.credit >= 0) {
      const dr = parseAmount(at(r, m.debit)), cr = parseAmount(at(r, m.credit));
      amount = dr === null || cr === null ? null : Math.round((Math.abs(cr) - Math.abs(dr)) * 100) / 100;
    } else {
      amount = parseAmount(at(r, m.amount));
      const t = at(r, m.drcr).trim().toUpperCase();
      if (amount !== null && m.drcr >= 0 && /^(D|DR|DEBIT|WITHDRAWAL|OUT)/.test(t)) amount = -Math.abs(amount);
      else if (amount !== null && m.drcr >= 0 && /^(C|CR|CREDIT|DEPOSIT|IN)/.test(t)) amount = Math.abs(amount);
    }
    if (amount === null) { errors.push({ row: i + 1, message: "Unreadable amount" }); continue; }
    if (amount === 0) continue;
    const bal = m.balance >= 0 ? parseAmount(at(r, m.balance)) : null;
    lines.push({ date, description, reference: at(r, m.reference).slice(0, 120), amount, balance: m.balance >= 0 && at(r, m.balance) ? bal : null, seq: lines.length });
  }
  return { lines, errors };
}

/** Parse a whole file. Pass a mapping to override the detected one. */
export function parseStatement(text: string, mapping?: Mapping): ParseResult {
  const rows = parseCsv(text);
  const m = mapping ?? detectMapping(rows);
  const header = m.headerRow >= 0 ? rows[m.headerRow] ?? [] : [];
  if (mappingProblem(m)) return { lines: [], errors: [], mapping: m, header, rows };
  const { lines, errors } = toLines(rows, m);
  return { lines, errors, mapping: m, header, rows };
}

/** Identity of a line for de-duplication: the same transaction in two overlapping statements gets the same key. */
export function lineKeys(lines: ParsedLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = [l.date, l.amount.toFixed(2), l.description.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 80), l.reference.toLowerCase()].join("|");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}|${n}`;
  });
}
