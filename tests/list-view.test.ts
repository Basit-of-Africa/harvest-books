import { test } from "node:test";
import assert from "node:assert/strict";
import { applyList, listHref, matchesSearch, pageWindow, parseListQuery, type ListSpec } from "../src/lib/list-view";

const spec: ListSpec = { sortable: ["date", "name", "amount"], defaultSort: "date", defaultDir: "desc", filters: { kind: ["Debtor", "Creditor"] } };
type R = { date: string; name: string; amount: number | null; kind: string };
const rows: R[] = [
  { date: "2026-01-05", name: "Adamu Feeds", amount: 5000, kind: "Creditor" },
  { date: "2026-01-02", name: "Blessing Stores", amount: 150000, kind: "Debtor" },
  { date: "2026-02-10", name: "Chika Poultry", amount: null, kind: "Debtor" },
  { date: "2026-01-02", name: "Item 10", amount: 20, kind: "Debtor" },
  { date: "2026-01-03", name: "Item 9", amount: 20, kind: "Debtor" },
];
const opts = { text: (r: R) => `${r.name} ${r.kind}`, date: (r: R) => r.date, filter: (r: R, k: string, v: string) => (r as any)[k] === v, value: (r: R, k: string) => (r as any)[k] };

test("parsing ignores anything not allowed", () => {
  const q = parseListQuery({ sort: "drop table", dir: "sideways", per: "7", page: "-3", kind: "Hacker", from: "2026-13", to: "x", q: "  feed " }, spec);
  assert.deepEqual(q, { q: "feed", sort: "date", dir: "desc", page: 1, per: 25, from: "", to: "", f: {} });
  const q2 = parseListQuery({ sort: "name", per: "50", page: "2", kind: "Debtor", from: "2026-03-01", to: "2026-01-01" }, spec);
  assert.deepEqual([q2.sort, q2.dir, q2.per, q2.page, q2.f, q2.from, q2.to], ["name", "asc", 50, 2, { kind: "Debtor" }, "2026-01-01", "2026-03-01"]);
});

test("search needs every word, in any order", () => {
  assert.ok(matchesSearch("Blessing Stores Debtor", "debtor bless"));
  assert.ok(!matchesSearch("Blessing Stores Debtor", "bless creditor"));
});

test("filter, date range, sort and page", () => {
  const q = parseListQuery({ kind: "Debtor", from: "2026-01-01", to: "2026-01-31", sort: "amount", dir: "desc" }, spec);
  const r = applyList(rows, q, opts);
  assert.deepEqual(r.items.map((x) => x.name), ["Blessing Stores", "Item 10", "Item 9"], "ties keep ledger order");
  const byName = applyList(rows, parseListQuery({ sort: "name" }, spec), opts);
  assert.deepEqual(byName.items.map((x) => x.name), ["Adamu Feeds", "Blessing Stores", "Chika Poultry", "Item 9", "Item 10"], "numbers in text sort naturally");
  const amt = applyList(rows, parseListQuery({ sort: "amount", dir: "asc" }, spec), opts);
  assert.equal(amt.items.at(-1)!.name, "Chika Poultry", "blanks go last");
  const amtDesc = applyList(rows, parseListQuery({ sort: "amount", dir: "desc" }, spec), opts);
  assert.equal(amtDesc.items.at(-1)!.name, "Chika Poultry", "blanks go last when descending too");
});

test("paging clamps to the last page", () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, name: `N${i}`, amount: i, kind: "Debtor" }));
  const r = applyList(many, parseListQuery({ page: "9" }, spec), opts);
  assert.deepEqual([r.page, r.pages, r.first, r.last, r.items.length], [3, 3, 51, 60, 10]);
  const none = applyList(many, parseListQuery({ q: "zzz" }, spec), opts);
  assert.deepEqual([none.total, none.first, none.last, none.pages], [0, 0, 0, 1]);
});

test("links keep the view, drop defaults and reset the page", () => {
  const q = parseListQuery({ q: "feed", kind: "Debtor", page: "3", per: "50" }, spec);
  assert.equal(listHref("/books/sales", q, spec, { sort: "name", dir: "asc" }), "/books/sales?q=feed&kind=Debtor&sort=name&dir=asc&per=50");
  assert.equal(listHref("/books/sales", q, spec, { page: 4 }), "/books/sales?q=feed&kind=Debtor&per=50&page=4");
  assert.equal(listHref("/books/sales", q, spec, { f: { kind: null }, q: "", per: 25 }), "/books/sales");
});

test("page window", () => {
  assert.deepEqual(pageWindow(1, 1), [1]);
  assert.deepEqual(pageWindow(5, 10), [1, null, 3, 4, 5, 6, 7, null, 10]);
  assert.deepEqual(pageWindow(2, 4), [1, 2, 3, 4]);
});
