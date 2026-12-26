import { BOOKS, type BookKey } from "./books";
import { fmtDate } from "./format";
import type { ListOptions, ListSpec } from "./list-view";

export const PARTY_STATUSES = ["Outstanding", "Part-paid", "Overdue", "Settled", "Credit"] as const;

/** Which columns sort and which select-type fields can filter a book's list. */
export function bookListSpec(book: BookKey): ListSpec {
  const def = BOOKS[book];
  const filters: Record<string, readonly string[]> = {};
  for (const f of def.fields) if (f.type === "select" && f.options && def.columns.some((c) => c.key === f.key)) filters[f.key] = f.options;
  if (book === "parties") filters.status = PARTY_STATUSES;
  // Running balances only make sense read in ledger order, so a balance column is not sortable.
  const sortable = def.columns.filter((c) => c.key !== "balance").map((c) => c.key);
  const ledger = book === "cash" || book === "petty" || book === "inventory";
  return { sortable, defaultSort: book === "parties" ? "dueDate" : "date", defaultDir: ledger || book === "parties" ? "asc" : "desc", filters };
}

export function bookFilterLabels(book: BookKey): { name: string; label: string; options: readonly string[] }[] {
  const spec = bookListSpec(book);
  const def = BOOKS[book];
  return Object.entries(spec.filters ?? {}).map(([name, options]) => ({ name, label: def.columns.find((c) => c.key === name)?.label ?? def.fields.find((f) => f.key === name)?.label ?? name, options }));
}

export function bookListOptions(book: BookKey): ListOptions<Record<string, any>> {
  const cols = BOOKS[book].columns;
  return {
    text: (r) => cols.map((c) => (c.kind === "date" ? `${r[c.key] ?? ""} ${fmtDate(r[c.key])}` : r[c.key] ?? "")).join(" "),
    date: (r) => r.date,
    filter: (r, k, v) => String(r[k] ?? "") === v,
    value: (r, k) => r[k],
  };
}
