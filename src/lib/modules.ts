/**
 * Feature modules a business can switch on and off in Settings. The core books (cash, sales, purchases, debtors and
 * creditors), the chart of accounts, team, settings and privacy are always on. Turning a module off hides it and blocks
 * its pages, actions and downloads; its records are kept, still count in the ledger and reports, and come back when it
 * is turned on again.
 */
export const MODULES = {
  petty: { name: "Petty cash", group: "Books", default: true, blurb: "A float for small day-to-day cash spending, topped up from the cash book.", routes: ["/books/petty"] },
  inventory: { name: "Inventory", group: "Books", default: true, blurb: "Stock of inputs, growing stock, produce and finished goods.", routes: ["/books/inventory"] },
  wages: { name: "Day-rate wages", group: "Books", default: true, blurb: "Casual workers paid by the day.", routes: ["/books/payroll"] },
  assets: { name: "Asset register", group: "Books", default: true, blurb: "Equipment, machinery and vehicles, with depreciation.", routes: ["/books/assets"] },
  reports: { name: "Financial reports", group: "Reports", default: true, blurb: "Profit and loss, balance sheet, and aged receivables and payables.", routes: ["/reports"] },
  invoicing: { name: "E-invoicing", group: "Sales", default: true, blurb: "Invoices and credit notes signed by the Nigeria Revenue Service (NRS), with PDFs and email.", routes: ["/invoices"] },
  payments: { name: "Online payments", group: "Sales", default: false, blurb: "Pay links on invoices through Paystack or Flutterwave, recorded in your books when paid.", routes: [], needs: "invoicing" },
  reminders: { name: "Payment reminders", group: "Sales", default: false, blurb: "Automatic emails to customers before and after an invoice is due.", routes: [], needs: "invoicing" },
  bank: { name: "Bank reconciliation", group: "Banking", default: false, blurb: "Import bank statements and match them to your cash book.", routes: ["/bank"] },
  payroll: { name: "Staff payroll", group: "People", default: false, blurb: "Monthly salaries with PAYE, pension, NHF and NSITF, payslips, and annual PAYE returns.", routes: ["/payroll"] },
  tax: { name: "VAT and withholding tax", group: "Tax", default: false, blurb: "Monthly VAT returns and withholding tax schedules, worked out from your books.", routes: ["/tax"] },
} as const satisfies Record<string, { name: string; group: string; default: boolean; blurb: string; routes: readonly string[]; needs?: string }>;

export type ModuleKey = keyof typeof MODULES;
export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];
export const DEFAULT_MODULES: ModuleKey[] = MODULE_KEYS.filter((k) => MODULES[k].default);
export const isModuleKey = (k: string): k is ModuleKey => k in MODULES;

/** The modules that are actually on: a module that needs another (payments needs invoicing) is off without it. */
export function enabledModules(stored: readonly string[] | null | undefined): Set<ModuleKey> {
  const on = new Set<ModuleKey>((stored ?? DEFAULT_MODULES).filter(isModuleKey));
  for (const k of [...on]) { const need = (MODULES[k] as { needs?: ModuleKey }).needs; if (need && !on.has(need)) on.delete(k); }
  return on;
}

export const hasModule = (b: { modules?: readonly string[] | null } | null | undefined, k: ModuleKey) => enabledModules(b?.modules).has(k);

/** Which module a page belongs to, if any (core pages return null). */
export function moduleForPath(pathname: string): ModuleKey | null {
  for (const k of MODULE_KEYS) if (MODULES[k].routes.some((r) => pathname === r || pathname.startsWith(r + "/"))) return k;
  return null;
}

/** Which module a book belongs to (the four core books return null). */
export const BOOK_MODULE: Partial<Record<string, ModuleKey>> = { petty: "petty", inventory: "inventory", payroll: "wages", assets: "assets" };
