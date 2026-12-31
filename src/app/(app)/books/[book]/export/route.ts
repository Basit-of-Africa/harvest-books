import { moduleCtx } from "@/lib/module-guard";
import { BOOK_MODULE } from "@/lib/modules";
import { NextResponse } from "next/server";
import { requireBusiness } from "@/lib/auth";
import { BOOKS, isBook } from "@/lib/books";
import { loadBook } from "@/lib/book-data";
import { todayISO } from "@/lib/format";
import { audit } from "@/lib/security";
import { csvCell } from "@/lib/csv";
import { applyList, isFiltered, parseListQuery } from "@/lib/list-view";
import { bookListOptions, bookListSpec } from "@/lib/book-list";

export async function GET(req: Request, { params }: { params: Promise<{ book: string }> }) {
  const { book } = await params;
  if (!isBook(book)) return new NextResponse("Not found", { status: 404 });
  const ctx = BOOK_MODULE[book] ? await moduleCtx(BOOK_MODULE[book]!) : await requireBusiness();
  if (!ctx) return new Response("Not found", { status: 404 });
  const { rows: all } = await loadBook(book, ctx.business);
  // Export what the person is looking at: same search, filters and order, every page.
  const q = parseListQuery(Object.fromEntries(new URL(req.url).searchParams), bookListSpec(book));
  const rows = applyList(all, q, bookListOptions(book)).filtered;
  const cols = BOOKS[book].columns;
  await audit({ action: "data.export_book", userId: ctx.user.id, businessId: ctx.business.id, target: book, meta: { rows: rows.length, filtered: isFiltered(q) } });
  const csv = [cols.map((c) => csvCell(c.label)).join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c.key])).join(","))].join("\n");
  return new NextResponse("﻿" + csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store", "content-disposition": `attachment; filename="${book}-${todayISO()}.csv"` },
  });
}
