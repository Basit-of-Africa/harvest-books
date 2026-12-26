/* Search, filter, sort and paging for list pages, driven entirely by URL parameters
   so every view is a plain link (bookmarkable, works without JavaScript, back button works). */

export const PER_PAGE = [25, 50, 100] as const;

export type ListSpec = {
  sortable: string[];
  defaultSort: string;
  defaultDir: "asc" | "desc";
  /** Filter name → allowed values. Anything else in the URL is ignored. */
  filters?: Record<string, readonly string[]>;
};

export type ListQuery = {
  q: string; sort: string; dir: "asc" | "desc"; page: number; per: number;
  from: string; to: string; f: Record<string, string>;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function parseListQuery(sp: Record<string, string | string[] | undefined>, spec: ListSpec): ListQuery {
  const one = (k: string) => { const v = sp[k]; return (Array.isArray(v) ? v[0] : v) ?? ""; };
  const sort = spec.sortable.includes(one("sort")) ? one("sort") : spec.defaultSort;
  const dir = one("dir") === "asc" || one("dir") === "desc" ? (one("dir") as "asc" | "desc") : sort === spec.defaultSort ? spec.defaultDir : "asc";
  const perN = Number(one("per"));
  const per = (PER_PAGE as readonly number[]).includes(perN) ? perN : PER_PAGE[0];
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(one("page"))) || 1));
  const f: Record<string, string> = {};
  for (const [k, allowed] of Object.entries(spec.filters ?? {})) if (allowed.includes(one(k))) f[k] = one(k);
  let from = ISO.test(one("from")) ? one("from") : "", to = ISO.test(one("to")) ? one("to") : "";
  if (from && to && from > to) [from, to] = [to, from];
  return { q: one("q").trim().slice(0, 100), sort, dir, page, per, from, to, f };
}

export const isFiltered = (q: ListQuery) => !!(q.q || q.from || q.to || Object.keys(q.f).length);

export type ListOptions<T> = {
  text: (row: T) => string;
  date?: (row: T) => string | null | undefined;
  filter?: (row: T, name: string, value: string) => boolean;
  value: (row: T, key: string) => unknown;
};

/** Words in the search must all appear somewhere in the row, in any order, case ignored. */
export function matchesSearch(haystack: string, q: string): boolean {
  if (!q) return true;
  const h = haystack.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => h.includes(w));
}

function compare(a: unknown, b: unknown): number {
  const empty = (v: unknown) => v === null || v === undefined || v === "";
  if (empty(a) || empty(b)) return empty(a) === empty(b) ? 0 : empty(a) ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "base" });
}

export function applyList<T>(rows: T[], q: ListQuery, o: ListOptions<T>) {
  const filtered = rows.filter((r) => {
    if (o.date && (q.from || q.to)) {
      const d = o.date(r) ?? "";
      if (!d || (q.from && d < q.from) || (q.to && d > q.to)) return false;
    }
    for (const [k, v] of Object.entries(q.f)) if (o.filter && !o.filter(r, k, v)) return false;
    return matchesSearch(o.text(r), q.q);
  });
  // Stable sort: rows that tie keep their ledger order.
  const blank = (v: unknown) => v === null || v === undefined || v === "";
  const sorted = filtered.map((r, i) => ({ r, i, v: o.value(r, q.sort) })).sort((a, b) => {
    const c = compare(a.v, b.v);
    if (c === 0) return a.i - b.i; // ties keep their ledger order
    return blank(a.v) || blank(b.v) ? c : q.dir === "asc" ? c : -c; // blanks stay last either way
  }).map((x) => x.r);
  const total = sorted.length;
  const pages = Math.max(1, Math.ceil(total / q.per));
  const page = Math.min(q.page, pages);
  const start = (page - 1) * q.per;
  return { items: sorted.slice(start, start + q.per), filtered: sorted, total, page, pages, first: total ? start + 1 : 0, last: Math.min(total, start + q.per) };
}

/** A link to the same list with some settings changed. Defaults are left out to keep URLs short. */
export function listHref(base: string, q: ListQuery, spec: ListSpec, patch: Partial<Omit<ListQuery, "f">> & { f?: Record<string, string | null> } = {}): string {
  const n = { ...q, ...patch, f: { ...q.f } };
  for (const [k, v] of Object.entries(patch.f ?? {})) if (v === null) delete n.f[k]; else n.f[k] = v;
  if (!("page" in patch)) n.page = 1; // any change of view starts again at page 1
  const p = new URLSearchParams();
  if (n.q) p.set("q", n.q);
  for (const [k, v] of Object.entries(n.f)) p.set(k, v);
  if (n.from) p.set("from", n.from);
  if (n.to) p.set("to", n.to);
  if (n.sort !== spec.defaultSort || n.dir !== spec.defaultDir) { p.set("sort", n.sort); p.set("dir", n.dir); }
  if (n.per !== PER_PAGE[0]) p.set("per", String(n.per));
  if (n.page > 1) p.set("page", String(n.page));
  const s = p.toString();
  return s ? `${base}?${s}` : base;
}

/** Page numbers to show: first, last, and two either side of the current page, with gaps as null. */
export function pageWindow(page: number, pages: number): (number | null)[] {
  const keep = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((n) => n >= 1 && n <= pages));
  const out: (number | null)[] = [];
  [...keep].sort((a, b) => a - b).forEach((n, i, arr) => { if (i && n - arr[i - 1] > 1) out.push(null); out.push(n); });
  return out;
}
