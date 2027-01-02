"use server";
import { requireModule } from "@/lib/module-guard";
import { revalidatePath } from "next/cache";
import { requireBusiness } from "@/lib/auth";
import { attempt, back, str } from "@/lib/flash";
import { isISODate, money, toNum } from "@/lib/format";
import { MAX_CSV_BYTES, type Mapping } from "@/lib/bank-csv";
import {
  createEntryFromLine, deleteStatement, importStatement, matchLine, reconciliationAt, setIgnored, unmatchLine, workspace,
} from "@/lib/bank";
import { db, schema } from "@/db";
import { audit } from "@/lib/security";

const HERE = "/bank";
const KEYS: (keyof Mapping)[] = ["date", "description", "reference", "debit", "credit", "amount", "balance", "drcr", "headerRow"];

/** The column choice comes from the browser, so it is rebuilt from known keys and bounded integers only. */
function readMapping(raw: string): Mapping | undefined {
  if (!raw) return undefined;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const m = {} as Mapping;
    for (const k of KEYS) {
      const v = Number(o[k]);
      m[k] = Number.isInteger(v) && v >= -1 && v < 500 ? v : -1;
    }
    return m;
  } catch { return undefined; }
}

export async function importBankStatement(fd: FormData) {
  const ctx = await requireModule("bank", "accountant");
  const text = String(fd.get("csv") ?? "");
  if (!text) back(HERE, "err", "Choose a CSV file exported from your bank.");
  if (Buffer.byteLength(text, "utf8") > MAX_CSV_BYTES) back(HERE, "err", "That file is too large. Export a shorter period, such as one quarter.");
  const filename = str(fd, "filename").replace(/[^\w .()-]/g, "").slice(0, 200);
  const res = await attempt(() => importStatement(ctx.business.id, ctx.user.id, filename, text, readMapping(str(fd, "mapping"))));
  if (!res.ok) back(HERE, "err", res.error);
  const r = res.value;
  await audit({ action: "bank.imported", userId: ctx.user.id, businessId: ctx.business.id, target: filename, meta: { added: r.added, skipped: r.skipped, closed: r.closed } });
  revalidatePath(HERE);
  if (!r.added) back(HERE, "err", `Every line in ${filename || "that file"} was already imported. Nothing was added.`);
  const extra = [r.closed ? `${r.closed} line${r.closed === 1 ? "" : "s"} in the closed period left out.` : "", r.skipped ? `${r.skipped} already imported line${r.skipped === 1 ? "" : "s"} skipped.` : "", r.errors.length ? `${r.errors.length} row${r.errors.length === 1 ? "" : "s"} could not be read (first: row ${r.errors[0]!.row}, ${r.errors[0]!.message}).` : ""].filter(Boolean).join(" ");
  back(HERE, "ok", `Imported ${r.added} statement line${r.added === 1 ? "" : "s"}. ${extra}`.trim());
}

export async function acceptMatch(fd: FormData) {
  const ctx = await requireModule("bank", "accountant");
  const res = await attempt(() => matchLine(ctx.business.id, ctx.user.id, str(fd, "lineId"), str(fd, "entryId")));
  if (!res.ok) back(HERE, "err", res.error);
  revalidatePath(HERE);
  back(HERE, "ok", "Matched.");
}

/** Accepts every confident suggestion, recomputed here rather than trusted from the page. */
export async function acceptAllConfident() {
  const ctx = await requireModule("bank", "accountant");
  const { suggestions } = await workspace(ctx.business.id);
  let n = 0;
  for (const s of suggestions.filter((x) => x.confident)) {
    const r = await attempt(() => matchLine(ctx.business.id, ctx.user.id, s.lineId, s.entryId));
    if (r.ok) n++;
  }
  revalidatePath(HERE);
  back(HERE, "ok", n ? `Matched ${n} line${n === 1 ? "" : "s"}.` : "There were no confident matches to accept.");
}

export async function unmatch(fd: FormData) {
  const ctx = await requireModule("bank", "accountant");
  const res = await attempt(() => unmatchLine(ctx.business.id, str(fd, "lineId")));
  if (!res.ok) back(HERE, "err", res.error);
  revalidatePath(HERE);
  back(HERE, "ok", "Unmatched. The line is back in the list to match.");
}

export async function ignoreLine(fd: FormData) {
  const ctx = await requireModule("bank", "accountant");
  const on = str(fd, "ignored") !== "0";
  const res = await attempt(() => setIgnored(ctx.business.id, str(fd, "lineId"), on));
  if (!res.ok) back(HERE, "err", res.error);
  revalidatePath(HERE);
  back(HERE, "ok", on ? "Line set aside. It won't count in the reconciliation." : "Line restored.");
}

export async function createFromLine(fd: FormData) {
  const ctx = await requireModule("bank", "accountant");
  const res = await attempt(() => createEntryFromLine(ctx.business.id, ctx.user.id, str(fd, "lineId"), str(fd, "accountId"), str(fd, "description")));
  if (!res.ok) back(HERE, "err", res.error);
  await audit({ action: "bank.entry_created", userId: ctx.user.id, businessId: ctx.business.id });
  revalidatePath("/", "layout");
  back(HERE, "ok", "Added to the cash book and matched.");
}

export async function removeStatement(fd: FormData) {
  const ctx = await requireModule("bank", "accountant");
  await deleteStatement(ctx.business.id, str(fd, "statementId"));
  await audit({ action: "bank.statement_deleted", userId: ctx.user.id, businessId: ctx.business.id });
  revalidatePath(HERE);
  back(HERE, "ok", "Statement removed. Cash book entries made from it stay in the books.");
}

export async function saveReconciliation(fd: FormData) {
  const ctx = await requireModule("bank", "accountant");
  const asAt = str(fd, "asAt"), raw = str(fd, "statementBalance").replace(/,/g, "");
  const where = `/bank/reconcile?asAt=${asAt}${raw ? `&balance=${encodeURIComponent(raw)}` : ""}`;
  if (!isISODate(asAt)) back("/bank/reconcile", "err", "Choose a valid date.");
  if (raw && !Number.isFinite(Number(raw))) back(where, "err", "Statement balance must be a number.");
  const rec = await reconciliationAt(ctx.business.id, asAt, raw ? toNum(raw) : undefined);
  if (!rec.result) back(where, "err", "Enter the closing balance shown on your bank statement.");
  if (!rec.result.balanced) back(where, "err", rec.unrecorded.length ? "Match or record every statement line up to this date first." : `It doesn't balance yet: there is a difference of ${money(rec.result.difference)}.`);
  await db.insert(schema.bankReconciliations).values({
    businessId: ctx.business.id, asAt, statementBalance: rec.statementBalance!, bookBalance: rec.bookBalance,
    depositsInTransit: rec.result.depositsInTransit, unpresentedPayments: rec.result.unpresentedPayments,
    notes: str(fd, "notes").slice(0, 500), completedBy: ctx.user.id,
  });
  await audit({ action: "bank.reconciled", userId: ctx.user.id, businessId: ctx.business.id, meta: { asAt, balance: rec.statementBalance } });
  revalidatePath("/bank/reconcile");
  back(`/bank/reconcile?asAt=${asAt}`, "ok", `Reconciled at ${asAt}. The bank statement and the cash book agree.`);
}
