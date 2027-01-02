"use server";
import { requireModule } from "@/lib/module-guard";
import { MODULES, enabledModules, hasModule, isModuleKey, type ModuleKey } from "@/lib/modules";
import { revalidatePath } from "next/cache";
import { DEFAULT_REMINDER_DAYS, REMINDER_DAYS } from "@/lib/reminder-math";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireBusiness } from "@/lib/auth";
import { attempt, back, str } from "@/lib/flash";
import { fmtDate, isISODate, toNum, todayISO } from "@/lib/format";
import { audit } from "@/lib/security";
import { assertPublicHttpsUrl } from "@/lib/net";
import { decryptCredentials, encryptCredentials, PROVIDERS, type NrsCredentials } from "@/lib/nrs/providers";
import { PAY_PROVIDERS } from "@/lib/payments/providers";
import { readPayCredentials, sealPayCredentials } from "@/lib/payments/service";

const TEXT = ["name", "tin", "description", "email", "phone", "street", "city", "state", "postalCode", "nrsBusinessId", "nrsServiceId", "codeInvoice", "codeCredit", "codeDebit", "bankDetails", "terms"] as const;

export async function saveBusiness(fd: FormData) {
  const ctx = await requireBusiness("owner");
  const patch: Record<string, any> = {};
  for (const k of TEXT) if (fd.has(k)) patch[k] = str(fd, k).slice(0, k === "terms" || k === "bankDetails" || k === "description" ? 2000 : 200);
  if (fd.has("country")) patch.country = str(fd, "country").toUpperCase().slice(0, 2);
  for (const k of ["invPrefix", "crnPrefix", "dbnPrefix"]) if (fd.has(k)) patch[k] = str(fd, k).replace(/[^A-Za-z]/g, "").toUpperCase() || undefined;
  if (fd.has("vatRate")) { const v = toNum(str(fd, "vatRate")); if (v < 0 || v > 100) back("/settings", "err", "VAT rate must be between 0 and 100."); patch.vatRate = v; }
  if (fd.has("fyStartMonth")) { const m = Number(str(fd, "fyStartMonth")); if (Number.isInteger(m) && m >= 1 && m <= 12) patch.fyStartMonth = m; }
  if (fd.has("brandColor")) { const c = str(fd, "brandColor"); if (/^#[0-9a-f]{6}$/i.test(c)) patch.brandColor = c; }
  if (patch.name === "") back("/settings", "err", "The business name cannot be empty.");
  if (patch.nrsServiceId && !/^[A-Za-z0-9]{8}$/.test(patch.nrsServiceId)) back("/settings", "err", "The NRS Service ID must be exactly 8 letters or numbers.");
  if (patch.nrsBusinessId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patch.nrsBusinessId)) back("/settings", "err", "The NRS Business ID must be the 36-character ID from your NRS profile.");
  if (patch.phone && !/^\+234\d{10}$/.test(patch.phone)) back("/settings", "err", "Use +234 format for the phone number, for example +2348012345678.");
  const logo = fd.get("logo");
  if (logo instanceof File && logo.size > 0) {
    if (logo.size > 150 * 1024) back("/settings", "err", "The logo must be under 150 KB. Use a smaller PNG or JPG.");
    if (!["image/png", "image/jpeg"].includes(logo.type)) back("/settings", "err", "Upload the logo as a PNG or JPG so it also prints on PDFs.");
    const bytes = Buffer.from(await logo.arrayBuffer());
    // Check the file really is what it says: the declared type comes from the browser and can't be trusted.
    const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (!png && !jpg) back("/settings", "err", "That file isn't a valid PNG or JPG image.");
    patch.logo = `data:${png ? "image/png" : "image/jpeg"};base64,${bytes.toString("base64")}`;
  }
  if (fd.get("removeLogo") === "on") patch.logo = "";
  Object.keys(patch).forEach((k) => patch[k] === undefined && delete patch[k]);
  await db.update(schema.businesses).set(patch).where(eq(schema.businesses.id, ctx.business.id));
  await audit({ action: "business.updated", userId: ctx.user.id, businessId: ctx.business.id, meta: { fields: Object.keys(patch) } });
  revalidatePath("/", "layout");
  back("/settings", "ok", "Setup saved.");
}

export async function saveNrsConnection(fd: FormData) {
  const ctx = await requireModule("invoicing", "owner");
  const provider = str(fd, "provider");
  if (!PROVIDERS.some((p) => p.id === provider)) back("/settings#nrs", "err", "Choose a connection type.");
  const res = await attempt(async () => {
    const cur: NrsCredentials = ctx.business.nrsCredentials ? decryptCredentials(ctx.business.nrsCredentials) : {};
    const next: NrsCredentials = { ...cur, baseUrl: str(fd, "baseUrl") || cur.baseUrl };
    for (const k of ["apiKey", "apiSecret", "publicKey", "certificate"] as const) { const v = str(fd, k); if (v) next[k] = v; }
    const paths = str(fd, "paths");
    if (paths) { const p = JSON.parse(paths); if (typeof p !== "object" || Array.isArray(p) || !p) throw new Error("Endpoint paths must be a JSON object.");
      for (const v of Object.values(p)) if (typeof v !== "string" || !/^\/[A-Za-z0-9/_\-.{}]*$/.test(v)) throw new Error("Each endpoint path must start with / and contain only letters, numbers and / _ - . { }");
      next.paths = p; } else delete next.paths;
    if (provider !== "sandbox" && next.baseUrl) await assertPublicHttpsUrl(next.baseUrl);
    await db.update(schema.businesses).set({ nrsProvider: provider, nrsCredentials: provider === "sandbox" && !next.apiKey ? "" : encryptCredentials(next) }).where(eq(schema.businesses.id, ctx.business.id));
  });
  if (!res.ok) back("/settings#nrs", "err", res.error);
  await audit({ action: "nrs.credentials_saved", userId: ctx.user.id, businessId: ctx.business.id, meta: { provider } });
  revalidatePath("/", "layout");
  back("/settings", "ok", "NRS connection saved. Secrets are stored encrypted and are never shown again.");
}

export async function clearNrsSecrets() {
  const ctx = await requireBusiness("owner");
  await db.update(schema.businesses).set({ nrsCredentials: "", nrsProvider: "sandbox" }).where(eq(schema.businesses.id, ctx.business.id));
  await audit({ action: "nrs.credentials_cleared", userId: ctx.user.id, businessId: ctx.business.id });
  revalidatePath("/", "layout");
  back("/settings", "ok", "NRS credentials removed. The sandbox is active.");
}

const KEY_FORMAT: Record<string, [RegExp, string]> = {
  paystack: [/^sk_(test|live)_[A-Za-z0-9]{20,80}$/, "A Paystack secret key starts with sk_live_ or sk_test_. Find it in Paystack under Settings, API Keys & Webhooks."],
  flutterwave: [/^FLWSECK(_TEST)?-[A-Za-z0-9]{20,80}-X$/, "A Flutterwave secret key starts with FLWSECK- or FLWSECK_TEST- and ends in -X. Find it in Flutterwave under Settings, API Keys."],
};

export async function savePayments(fd: FormData) {
  const ctx = await requireModule("payments", "owner");
  const provider = str(fd, "payProvider");
  if (!PAY_PROVIDERS.some((p) => p.id === provider)) back("/settings#payments", "err", "Choose how customers pay.");
  const cur = readPayCredentials(ctx.business);
  const switching = provider !== ctx.business.payProvider;
  // Keys belong to one provider: switching provider starts with empty keys rather than sending one provider's key to another.
  const next = switching ? {} : { ...cur };
  const key = str(fd, "secretKey"), hash = str(fd, "webhookHash");
  if (key) next.secretKey = key;
  if (hash) { if (hash.length < 16 || hash.length > 128) back("/settings#payments", "err", "Make the Flutterwave secret hash 16 to 128 characters long."); next.webhookHash = hash; }
  if (provider === "paystack" || provider === "flutterwave") {
    const [re, msg] = KEY_FORMAT[provider];
    if (!next.secretKey) back("/settings#payments", "err", `Add your ${provider === "paystack" ? "Paystack" : "Flutterwave"} secret key.`);
    if (!re.test(next.secretKey!)) back("/settings#payments", "err", msg);
    if (provider === "flutterwave" && !next.webhookHash) back("/settings#payments", "err", "Add the secret hash you set in Flutterwave's webhook settings, so payment notifications can be checked.");
  }
  const keep = provider === "paystack" || provider === "flutterwave";
  await db.update(schema.businesses).set({ payProvider: provider, payCredentials: keep ? sealPayCredentials(next) : "" }).where(eq(schema.businesses.id, ctx.business.id));
  await audit({ action: "payment.settings_saved", userId: ctx.user.id, businessId: ctx.business.id, meta: { provider, live: /_live_|^FLWSECK-/.test(next.secretKey ?? "") } });
  revalidatePath("/", "layout");
  back("/settings", "ok", provider === "none" ? "Online payments turned off. Existing payment links stop working." : "Payment settings saved.");
}

export async function clearPayments() {
  const ctx = await requireBusiness("owner");
  await db.update(schema.businesses).set({ payProvider: "none", payCredentials: "" }).where(eq(schema.businesses.id, ctx.business.id));
  await audit({ action: "payment.settings_cleared", userId: ctx.user.id, businessId: ctx.business.id });
  revalidatePath("/", "layout");
  back("/settings", "ok", "Payment keys removed and online payments turned off.");
}

export async function addAccount(fd: FormData) {
  const ctx = await requireBusiness("owner");
  const code = str(fd, "code"), name = str(fd, "name"), type = str(fd, "type");
  if (!/^\d{4}$/.test(code)) back("/settings#accounts", "err", "Account codes are four digits, for example 6150.");
  if (!name) back("/settings#accounts", "err", "Add the account name.");
  if (!["asset", "liability", "equity", "income", "expense"].includes(type)) back("/settings#accounts", "err", "Choose the account type.");
  const res = await attempt(() => db.insert(schema.accounts).values({ businessId: ctx.business.id, code, name, type: type as any }));
  if (!res.ok) back("/settings#accounts", "err", res.error.includes("duplicate") ? `Code ${code} is already used.` : res.error);
  back("/settings", "ok", `${code} ${name} added.`);
}

export async function saveReminders(fd: FormData) {
  const ctx = await requireModule("reminders", "owner");
  const on = fd.get("remindersOn") === "on";
  // Only the steps offered on the form are accepted, whatever the browser sends.
  const days = [...new Set(fd.getAll("reminderDays").map(Number))].filter((d) => (REMINDER_DAYS as readonly number[]).includes(d)).sort((a, b) => a - b);
  if (on && !days.length) back("/settings#reminders", "err", "Choose at least one day to send reminders on.");
  await db.update(schema.businesses).set({ remindersOn: on, reminderDays: days.length ? days : DEFAULT_REMINDER_DAYS }).where(eq(schema.businesses.id, ctx.business.id));
  await audit({ action: "reminders.settings_saved", userId: ctx.user.id, businessId: ctx.business.id, meta: { on, days } });
  revalidatePath("/", "layout");
  back("/settings#reminders", "ok", on ? "Reminders on. They go out each morning for signed, unpaid invoices." : "Reminders turned off.");
}

/** Owners choose which feature modules are on. Records in a module that is turned off are kept. */
export async function saveModules(fd: FormData) {
  const ctx = await requireBusiness("owner");
  const chosen = [...new Set(fd.getAll("modules").map(String))].filter(isModuleKey);
  const before = new Set((ctx.business.modules ?? []).filter(isModuleKey));
  await db.update(schema.businesses).set({ modules: chosen }).where(eq(schema.businesses.id, ctx.business.id));
  // Reminders stop sending whenever they end up off, including when e-invoicing (which they need) is turned off,
  // so turning modules back on later never restarts emails nobody switched back on.
  if (hasModule(ctx.business, "reminders") && !enabledModules(chosen).has("reminders")) await db.update(schema.businesses).set({ remindersOn: false }).where(eq(schema.businesses.id, ctx.business.id));
  const added = chosen.filter((k) => !before.has(k)), removed = [...before].filter((k) => !chosen.includes(k));
  await audit({ action: "modules.changed", userId: ctx.user.id, businessId: ctx.business.id, meta: { on: added, off: removed } });
  revalidatePath("/", "layout");
  const name = (ks: ModuleKey[]) => ks.map((k) => MODULES[k].name).join(", ");
  back("/settings#modules", "ok", added.length || removed.length ? [added.length ? `Turned on: ${name(added)}.` : "", removed.length ? `Turned off: ${name(removed)}.` : ""].filter(Boolean).join(" ") : "No changes.");
}

/** Close the books up to a date (or reopen them). Owners only; every change is audited. */
export async function saveLockDate(fd: FormData) {
  const ctx = await requireBusiness("owner");
  const clear = str(fd, "op") === "clear";
  const date = str(fd, "lockDate");
  if (!clear && !isISODate(date)) back("/settings#lock", "err", "Choose the last day to close.");
  if (!clear && date >= todayISO()) back("/settings#lock", "err", "The lock date must be in the past.");
  const before = ctx.business.lockDate ? String(ctx.business.lockDate) : null;
  await db.update(schema.businesses).set({ lockDate: clear ? null : date }).where(eq(schema.businesses.id, ctx.business.id));
  await audit({ action: "books.lock_changed", userId: ctx.user.id, businessId: ctx.business.id, meta: { from: before, to: clear ? null : date } });
  revalidatePath("/", "layout");
  back("/settings#lock", "ok", clear ? "The books are open again: every period can be changed." : `Books closed up to ${fmtDate(date)}.`);
}
