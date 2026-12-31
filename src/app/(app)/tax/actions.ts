"use server";
import { requireModule } from "@/lib/module-guard";
import { revalidatePath } from "next/cache";
import { requireBusiness } from "@/lib/auth";
import { attempt, back, str } from "@/lib/flash";
import { isISODate, todayISO } from "@/lib/format";
import { periodLabel } from "@/lib/payroll-math";
import { isMonth } from "@/lib/tax-math";
import { fileVat, payVat, payWht, undoTaxPayment, undoVat } from "@/lib/tax";
import { audit } from "@/lib/security";

/** One form for every action on the tax page: op says which. */
export async function taxAction(fd: FormData) {
  const ctx = await requireModule("tax", "accountant");
  const period = str(fd, "period"), op = str(fd, "op");
  if (!isMonth(period)) back("/tax", "err", "Choose a month.");
  const here = `/tax?period=${period}`;
  const date = str(fd, "date") || todayISO(), ref = str(fd, "ref"), id = str(fd, "id");
  if ((op === "vat_pay" || op === "wht_pay") && !isISODate(date)) back(here, "err", "Enter the date it was paid.");
  const b = ctx.business, u = ctx.user.id;
  const run = async (fn: () => Promise<void>, action: Parameters<typeof audit>[0]["action"], ok: string) => {
    const r = await attempt(fn);
    if (!r.ok) back(here, "err", r.error);
    await audit({ action, userId: u, businessId: b.id, target: period, meta: { op } });
    revalidatePath("/tax");
    back(here, "ok", ok);
  };
  const label = periodLabel(period);
  switch (op) {
    case "vat_file": return run(() => fileVat(b, period, ref, u), "tax.vat_filed", `VAT return for ${label} recorded as filed.`);
    case "vat_unfile": return run(() => undoVat(b, id), "tax.vat_unfiled", `VAT return for ${label} reopened.`);
    case "vat_pay": return run(() => payVat(b, id, date, ref, u), "tax.vat_paid", `VAT payment for ${label} added to the cash book.`);
    case "vat_unpay": return run(() => undoTaxPayment(b, "vat_pay", id), "tax.payment_undone", "VAT payment removed from the cash book.");
    case "wht_pay": return run(() => payWht(b, period, date, ref, u), "tax.wht_paid", `Withholding tax for ${label} added to the cash book.`);
    case "wht_unpay": return run(() => undoTaxPayment(b, "wht_remit", period), "tax.payment_undone", "Withholding tax payment removed from the cash book.");
  }
  back(here, "err", "Unknown action.");
}
