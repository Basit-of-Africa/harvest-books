import { Activity, ArrowDown, ArrowDownLeft, ArrowUp, ArrowUpRight, BarChart3, HandCoins, Landmark, Minus, ShoppingCart, Sprout, TrendingUp } from "lucide-react";
import Link from "next/link";
import { and, asc, eq, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireBusiness } from "@/lib/auth";
import { hasModule } from "@/lib/modules";
import { fyStart } from "@/lib/report-math";
import { bookTotals, journalSummary, monthlyCash } from "@/lib/summary";
import { MONTHS, compactMoney, fmtDate, isISODate, money, r2, todayISO } from "@/lib/format";
import { Flash } from "@/components/Flash";
import { comparisonPeriod, daysOverdue, trend } from "@/lib/dashboard-math";

export const metadata = { title: "Monthly summary" };

function presets(today: string, fyStartMonth = 1) {
  const [y, m] = today.split("-").map(Number);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return {
    month: { label: "This month", from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) },
    last: { label: "Last month", from: iso(new Date(Date.UTC(y, m - 2, 1))), to: iso(new Date(Date.UTC(y, m - 1, 0))) },
    ytd: { label: fyStartMonth === 1 ? "Year to date" : "Financial year to date", from: fyStart(today, fyStartMonth), to: today },
    all: { label: "All time", from: "", to: "" },
  } as Record<string, { label: string; from: string; to: string }>;
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await requireBusiness();
  const b = ctx.business;
  const sp = await searchParams;
  const today = todayISO();
  const P = presets(today, ctx.business.fyStartMonth);
  const preset = sp.p && P[sp.p] ? sp.p : sp.from || sp.to ? "custom" : "ytd";
  const from = preset === "custom" ? (isISODate(sp.from) ? sp.from : "") : P[preset].from;
  const to = preset === "custom" ? (isISODate(sp.to) ? sp.to : "") : P[preset].to;

  const cmp = comparisonPeriod(preset, from, to);
  const [t, j, chart, overdue, unsigned, overdueCount, pt, pj] = await Promise.all([
    bookTotals(b.id, from || undefined, to || undefined),
    journalSummary(b.id, from || undefined, to || undefined),
    monthlyCash(b.id, (to || today).slice(0, 4)),
    db.select().from(schema.parties).where(and(eq(schema.parties.businessId, b.id), lt(schema.parties.dueDate, today), sql`${schema.parties.amount} > ${schema.parties.paid}`)).orderBy(asc(schema.parties.dueDate)).limit(6),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.invoices).where(and(eq(schema.invoices.businessId, b.id), sql`${schema.invoices.nrsStatus} in ('draft','validated','failed')`, isNull(schema.invoices.postedAt))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.parties).where(and(eq(schema.parties.businessId, b.id), lt(schema.parties.dueDate, today), sql`${schema.parties.amount} > ${schema.parties.paid}`)),
    cmp ? bookTotals(b.id, cmp.from, cmp.to) : null,
    cmp ? journalSummary(b.id, cmp.from, cmp.to) : null,
  ]);
  const signedReal = await db.select({ n: sql<number>`count(*)::int` }).from(schema.invoices).where(and(eq(schema.invoices.businessId, b.id), sql`${schema.invoices.nrsStatus} in ('signed','transmitted')`, eq(schema.invoices.nrsSimulated, false)));
  const netVat = r2(j.outputVat - j.inputVat);
  const ready: [boolean, string][] = [
    [!!(b.name && b.tin), "Business name and TIN"],
    [/^[0-9a-f-]{36}$/i.test(b.nrsBusinessId), "NRS Business ID"],
    [/^[A-Za-z0-9]{8}$/.test(b.nrsServiceId), "NRS Service ID for IRNs"],
    [/^\+234\d{10}$/.test(b.phone) && !!b.email, "Business email and +234 phone"],
    [!!(b.street && b.city), "Business address"],
    [b.nrsProvider !== "sandbox", "Live NRS connection"],
    [signedReal[0].n > 0, "First invoice signed by NRS"],
  ];

  const readyDone = ready.filter(([ok]) => ok).length;
  const hasChart = chart.ins.some((v) => v) || chart.outs.some((v) => v);
  const max = Math.max(1, ...chart.ins, ...chart.outs);
  const W = 720, H = 230, L = 56, B = 26, T = 12, cw = (W - L - 8) / 12, bw = Math.min(16, cw / 3);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const year = (to || today).slice(0, 4);
  const Fig = ({ k, v, s, lead, icon, gold, prev, upIsGood = true }: { k: string; v: number; s?: string; lead?: boolean; icon: React.ReactNode; gold?: boolean; prev?: number; upIsGood?: boolean }) => {
    const tr = cmp && prev !== undefined && (v !== 0 || prev !== 0) ? trend(v, prev, upIsGood) : null;
    const Arrow = tr?.dir === "up" ? ArrowUp : tr?.dir === "down" ? ArrowDown : Minus;
    return (
      <div className={`fig${lead ? " lead" : ""}`}>
        <span className={`ico${gold ? " gold" : ""}`} aria-hidden="true">{icon}</span>
        <span className="k">{k}</span>
        <span className={`v${!lead && v < 0 ? " neg" : ""}`}>{money(v)}</span>
        {tr && (
          <span className="trend" title={`${cmp!.label.replace(/^vs /, "Compared with ")}: ${money(prev)}`}>
            <span className={`delta ${tr.tone}`}>
              <Arrow aria-hidden="true" />
              <span className="sr-only">{tr.dir === "up" ? "Up" : tr.dir === "down" ? "Down" : "No change"}</span>
              {tr.pct === null ? `${v - prev! > 0 ? "+" : "−"}${money(Math.abs(v - prev!))}` : `${tr.pct > 0 ? "+" : tr.pct < 0 ? "−" : ""}${Math.abs(tr.pct)}%`}
            </span>
            <span className="vs">{cmp!.label}</span>
          </span>
        )}
        {s && <span className="s">{s}</span>}
      </div>
    );
  };

  return (
    <div className="wrap">
      <div className="head"><div className="titles"><h1>Monthly summary</h1><p className="lede">Totals for the period you choose, pulled from every book, with profit and VAT from the double-entry journal underneath.</p></div></div>
      <Flash ok={sp.ok} err={sp.err} />
      <form className="period" method="get">
        <nav className="seg" aria-label="Period">
          {Object.entries(P).map(([k, v]) => <Link key={k} href={`/dashboard?p=${k}`} aria-current={preset === k ? "true" : undefined}>{v.label}</Link>)}
        </nav>
        <label className="row small muted" htmlFor="from">From <input id="from" name="from" type="date" defaultValue={from} /></label>
        <label className="row small muted" htmlFor="to">to <input id="to" name="to" type="date" defaultValue={to} /></label>
        <button type="submit">Apply</button>
      </form>

      <div className="figs">
        <Fig lead icon={<Landmark />} k="Cash at bank and in hand" v={j.cash} prev={pj?.cash} s={`Petty cash ${money(j.petty)}`} />
        <Fig icon={<HandCoins />} k="Total sales" v={t.sales} prev={pt?.sales} s="Sales book, before VAT" />
        <Fig icon={<ShoppingCart />} gold k="Total purchases" v={t.purchases} prev={pt?.purchases} upIsGood={false} s="Purchases book" />
        <Fig icon={<Sprout />} k="Gross margin" v={t.grossMargin} prev={pt?.grossMargin} s="Sales less purchases" />
        <Fig icon={<ArrowDownLeft />} k="Total cash in" v={t.cashIn} prev={pt?.cashIn} s="Cash book" />
        <Fig icon={<ArrowUpRight />} gold k="Total cash out" v={t.cashOut} prev={pt?.cashOut} upIsGood={false} s="Cash book" />
        <Fig icon={<Activity />} k="Net cash flow" v={t.netCash} prev={pt?.netCash} s="Cash in less cash out" />
        <Fig icon={<TrendingUp />} gold k="Profit for the period" v={j.profit} prev={pj?.profit} s={`Payroll ${money(t.payroll)}, petty cash ${money(t.petty)}`} />
      </div>

      <div className="cols">
        <section className="panel">
          <div className="panel-h"><h2>Cash in and out by month, {year}</h2><div className="legend"><span><i style={{ background: "var(--ledger-2)" }} />Money in</span><span><i style={{ background: "var(--gold)" }} />Money out</span></div></div>
          {hasChart ? (<>
          <div className="chart" tabIndex={0} role="group" aria-label={`Chart of cash in and out by month, ${year}`}>
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Cash in and out by month for ${year}`}>
              {[0, max / 2, max].map((v, i) => (<g key={i}><line x1={L} x2={W - 8} y1={y(v)} y2={y(v)} stroke="var(--rule)" /><text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{compactMoney(v)}</text></g>))}
              {MONTHS.map((mn, i) => {
                const cx = L + cw * i + cw / 2;
                return (<g key={mn}>
                  <rect x={cx - bw - 1} y={y(chart.ins[i])} width={bw} height={Math.max(0, H - B - y(chart.ins[i]))} rx="3" fill="var(--ledger-2)"><title>{`${mn} in ${money(chart.ins[i])}`}</title></rect>
                  <rect x={cx + 1} y={y(chart.outs[i])} width={bw} height={Math.max(0, H - B - y(chart.outs[i]))} rx="3" fill="var(--gold)"><title>{`${mn} out ${money(chart.outs[i])}`}</title></rect>
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">{mn}</text></g>);
              })}
            </svg>
          </div>
          <details className="figtable">
            <summary>Show the figures</summary>
            <div className="tbl"><table>
              <caption className="sr-only">Cash in and out by month, {year}</caption>
              <thead><tr><th scope="col">Month</th><th scope="col" className="r">Money in</th><th scope="col" className="r">Money out</th><th scope="col" className="r">Net</th></tr></thead>
              <tbody>{MONTHS.map((mn, i) => (chart.ins[i] || chart.outs[i]) ? <tr key={mn}><td>{mn}</td><td className="r">{money(chart.ins[i])}</td><td className="r">{money(chart.outs[i])}</td><td className={`r${chart.ins[i] - chart.outs[i] < 0 ? " neg" : ""}`}>{money(chart.ins[i] - chart.outs[i])}</td></tr> : null)}</tbody>
            </table></div>
          </details>
          </>) : (
            <div className="empty"><BarChart3 aria-hidden="true" /><b>No cash movements in {year}</b><span className="small">Entries in the cash book appear here month by month.</span><Link className="btn ghost" href="/books/cash">Open the cash book</Link></div>
          )}
        </section>
        <section className="panel">
          <div className="panel-h"><h2>VAT for the period</h2></div>
          <dl className="kv">
            <dt>Output VAT charged</dt><dd>{money(j.outputVat)}</dd>
            <dt>Input VAT paid</dt><dd>{money(j.inputVat)}</dd>
            <div className="sep" />
            <dt className="strong">{netVat >= 0 ? "Net VAT payable" : "Net VAT recoverable"}</dt><dd>{money(Math.abs(netVat))}</dd>
            {hasModule(b, "invoicing") && <><div className="sep" />
            <dt>Invoices not yet signed</dt><dd>{unsigned[0].n ? <Link href="/invoices" className="chip warn dot">{unsigned[0].n}</Link> : "0"}</dd></>}
          </dl>
          <p className="hint" style={{ marginTop: 12 }}>From the journal: VAT on cash sales, purchases and posted e-invoices.</p>
        </section>
      </div>

      <div className="cols">
        <section className="panel">
          <div className="panel-h"><h2>Owed to you and by you</h2><Link className="btn ghost" href="/books/parties">Open ledger</Link></div>
          <dl className="kv"><dt>Debtors owe you</dt><dd>{money(j.receivable)}</dd><dt>You owe creditors</dt><dd>{money(j.payable)}</dd></dl>
          {overdue.length ? (<>
            <div className="panel-sub"><h3>Overdue</h3><span className="chip bad">{overdueCount[0].n}</span></div>
            <div className="tbl desk-only"><table>
              <caption className="sr-only">Overdue amounts, oldest first</caption>
              <thead><tr><th scope="col">Who</th><th scope="col">Due</th><th scope="col" className="r">Late</th><th scope="col" className="r">Outstanding</th></tr></thead>
              <tbody>{overdue.map((p) => { const late = daysOverdue(p.dueDate!, today); return <tr key={p.id}><td>{p.name} <span className={`chip ${p.kind === "Debtor" ? "ledger" : "stamp"}`}>{p.kind}</span></td><td className="d">{fmtDate(p.dueDate)}</td><td className="r"><span className={`chip dot ${late > 60 ? "bad" : "warn"}`}>{late} days</span></td><td className="r">{money(p.amount - p.paid)}</td></tr>; })}</tbody>
            </table></div>
            <ul className="cardlist mob-only" aria-label="Overdue amounts, oldest first">
              {overdue.map((p) => { const late = daysOverdue(p.dueDate!, today); return (
                <li key={p.id}>
                  <div className="cl-top"><b>{p.name}</b><span className="amt">{money(p.amount - p.paid)}</span></div>
                  <div className="cl-meta"><span className={`chip ${p.kind === "Debtor" ? "ledger" : "stamp"}`}>{p.kind}</span><span>Due {fmtDate(p.dueDate)}</span><span className={`chip dot ${late > 60 ? "bad" : "warn"}`}>{late} days late</span></div>
                </li>); })}
            </ul>
            {overdueCount[0].n > overdue.length && hasModule(b, "reports") && <p className="small" style={{ marginTop: 10 }}><Link href="/reports/aged-receivables">See all {overdueCount[0].n} in the aged reports</Link></p>}
          </>) : <div className="empty compact"><b>Nothing overdue</b><span className="small">Every debtor and creditor is within terms.</span></div>}
        </section>
        {hasModule(b, "invoicing") && (
        <section className="panel">
          <div className="panel-h"><h2>E-invoicing readiness</h2><Link className="btn ghost" href="/settings">Open setup</Link></div>
          <div className="progress-row"><span className="small"><b>{readyDone} of {ready.length}</b> done</span><div className="progress" role="progressbar" aria-label="E-invoicing readiness" aria-valuemin={0} aria-valuemax={ready.length} aria-valuenow={readyDone}><span style={{ width: `${(readyDone / ready.length) * 100}%` }} /></div></div>
          <ul className="checklist">{ready.map(([ok, l]) => <li key={l}><span className={`tick${ok ? " on" : ""}`} aria-hidden="true" /><span>{l}{!ok && <span className="muted small"> to do</span>}</span></li>)}</ul>
        </section>
        )}
      </div>
    </div>
  );
}
