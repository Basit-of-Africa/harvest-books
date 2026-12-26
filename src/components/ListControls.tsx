import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { PER_PAGE, isFiltered, listHref, pageWindow, type ListQuery, type ListSpec } from "@/lib/list-view";

type Filter = { name: string; label: string; options: readonly string[] | { value: string; label: string }[] };

/** Search, filters, date range and rows-per-page as one GET form: every view is a link. */
export function ListToolbar({ base, q, spec, filters = [], dated = true, total, all, noun, searchLabel }: {
  base: string; q: ListQuery; spec: ListSpec; filters?: Filter[]; dated?: boolean; total: number; all: number; noun: [string, string]; searchLabel: string;
}) {
  const keepSort = q.sort !== spec.defaultSort || q.dir !== spec.defaultDir;
  return (
    <div className="list-tools">
      <form className="lt-form" method="get" action={base} role="search" aria-label={searchLabel}>
        {keepSort && <><input type="hidden" name="sort" value={q.sort} /><input type="hidden" name="dir" value={q.dir} /></>}
        <label className="lt-search">
          <Search aria-hidden="true" />
          <span className="sr-only">{searchLabel}</span>
          <input type="search" name="q" defaultValue={q.q} placeholder={searchLabel + "…"} maxLength={100} />
        </label>
        {filters.map((f) => (
          <label key={f.name} className="lt-field"><span>{f.label}</span>
            <select name={f.name} defaultValue={q.f[f.name] ?? ""}>
              <option value="">All</option>
              {f.options.map((o) => typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        ))}
        {dated && <>
          <label className="lt-field"><span>From</span><input type="date" name="from" defaultValue={q.from} /></label>
          <label className="lt-field"><span>To</span><input type="date" name="to" defaultValue={q.to} /></label>
        </>}
        <label className="lt-field lt-per"><span>Rows</span>
          <select name="per" defaultValue={String(q.per)}>{PER_PAGE.map((n) => <option key={n}>{n}</option>)}</select>
        </label>
        <button type="submit">Apply</button>
      </form>
      <div className="lt-meta" role="status">
        <span><b>{total.toLocaleString("en-NG")}</b> {total === 1 ? noun[0] : noun[1]}{isFiltered(q) && <> of {all.toLocaleString("en-NG")}</>}</span>
        {isFiltered(q) && <Link className="lt-clear" href={listHref(base, q, spec, { q: "", from: "", to: "", f: Object.fromEntries(Object.keys(q.f).map((k) => [k, null])) })}><X aria-hidden="true" />Clear filters</Link>}
      </div>
    </div>
  );
}

/** A column header that sorts the list when clicked, with aria-sort on the sorted column. */
export function SortTh({ base, q, spec, k, label, className }: { base: string; q: ListQuery; spec: ListSpec; k: string; label: string; className?: string }) {
  if (!spec.sortable.includes(k)) return <th scope="col" className={className}>{label}</th>;
  const active = q.sort === k;
  const next = active ? (q.dir === "asc" ? "desc" : "asc") : k === spec.defaultSort ? spec.defaultDir : "asc";
  const Icon = !active ? ArrowUpDown : q.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" className={className} aria-sort={active ? (q.dir === "asc" ? "ascending" : "descending") : undefined}>
      <Link className={`sort${active ? " on" : ""}`} href={listHref(base, q, spec, { sort: k, dir: next })} scroll={false}>
        {label}<Icon aria-hidden="true" /><span className="sr-only">{active ? `, sorted ${q.dir === "asc" ? "ascending" : "descending"}. Change order` : ", sort"}</span>
      </Link>
    </th>
  );
}

/** Previous, numbered pages and next, plus "Showing 1–25 of 312". */
export function Pager({ base, q, spec, res }: { base: string; q: ListQuery; spec: ListSpec; res: { page: number; pages: number; first: number; last: number; total: number } }) {
  if (!res.total) return null;
  const href = (page: number) => listHref(base, q, spec, { page });
  return (
    <nav className="pager" aria-label="Pages">
      <span className="muted">Showing {res.first.toLocaleString("en-NG")}–{res.last.toLocaleString("en-NG")} of {res.total.toLocaleString("en-NG")}</span>
      {res.pages > 1 && <div className="pg">
        {res.page > 1 ? <Link href={href(res.page - 1)} rel="prev"><ChevronLeft aria-hidden="true" /><span className="sr-only">Previous page</span></Link> : <span className="off" aria-hidden="true"><ChevronLeft /></span>}
        {pageWindow(res.page, res.pages).map((n, i) => n === null ? <span key={`g${i}`} className="gap" aria-hidden="true">…</span>
          : n === res.page ? <span key={n} className="cur" aria-current="page">{n}</span>
          : <Link key={n} href={href(n)} aria-label={`Page ${n}`}>{n}</Link>)}
        {res.page < res.pages ? <Link href={href(res.page + 1)} rel="next"><ChevronRight aria-hidden="true" /><span className="sr-only">Next page</span></Link> : <span className="off" aria-hidden="true"><ChevronRight /></span>}
      </div>}
    </nav>
  );
}
