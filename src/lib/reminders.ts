import "server-only";
import { hasModule } from "@/lib/modules";
import { and, desc, eq, gt, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { toNum, todayISO } from "./format";
import { mailConfigured, sendMail } from "./mail";
import { KIND_LABEL } from "./nrs/core";
import { invoicePdf } from "./pdf";
import { amountDue, enablePayLink, payBlocker, payUrl } from "./payments/service";
import { reminderEmail, stepToSend, type History } from "./reminder-math";
import { audit } from "./security";

type Business = typeof schema.businesses.$inferSelect;
type Invoice = typeof schema.invoices.$inferSelect;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PER_BUSINESS_PER_RUN = 100;

/** Why an invoice can't get a reminder, or null. `auto` adds the business switch and the per-invoice pause. */
export function reminderBlocker(b: Pick<Business, "remindersOn" | "modules">, inv: Invoice, auto: boolean): string | null {
  if (!hasModule(b, "reminders")) return "Payment reminders are switched off for this business.";
  if (auto && !b.remindersOn) return "Reminders are off for this business.";
  if (auto && inv.remindersPaused) return "Reminders are paused for this invoice.";
  if (inv.kind === "credit") return "Credit notes don't get reminders.";
  if (!["signed", "transmitted"].includes(inv.nrsStatus)) return "Reminders start once the invoice is signed by NRS.";
  if (amountDue(inv) <= 0) return "This invoice is paid.";
  if (!inv.dueDate) return "Add a due date to the invoice so reminders know when to go out.";
  if (!EMAIL.test(inv.customer.email ?? "")) return "Add the customer's email address to the invoice.";
  return null;
}

/** Lagos calendar date of a timestamp. */
const watDate = (d: Date) => new Date(d.getTime() + 3600_000).toISOString().slice(0, 10);

export async function reminderHistory(businessId: string, invoiceId: string) {
  return db.select().from(schema.invoiceReminders).where(and(eq(schema.invoiceReminders.businessId, businessId), eq(schema.invoiceReminders.invoiceId, invoiceId))).orderBy(desc(schema.invoiceReminders.createdAt)).limit(30);
}
export const toHistory = (rows: (typeof schema.invoiceReminders.$inferSelect)[]): History => rows.map((r) => ({ day: r.day, status: r.status, sentOn: watDate(r.createdAt) }));

/**
 * Claim, build and send one reminder. The claim row goes in first: if another run already claimed this
 * step the insert does nothing and no email is sent. Returns whether an email went out.
 */
export async function sendReminder(b: Business, inv: Invoice, day: number | null, userId: string | null): Promise<{ ok: boolean; message: string }> {
  const due = amountDue(inv);
  const to = inv.customer.email.trim();
  const [claim] = await db.insert(schema.invoiceReminders).values({ businessId: b.id, invoiceId: inv.id, day, sentTo: to, amountDue: due, sentBy: userId }).onConflictDoNothing().returning();
  if (!claim) return { ok: false, message: "That reminder was already sent." };
  try {
    // With online payments on, every reminder carries a link: the easiest way to get paid is to make paying easy.
    let token = inv.payToken;
    if (!token && b.payProvider !== "none" && !payBlocker(b, inv)) token = await enablePayLink(b, inv, userId);
    const withLink = { ...inv, payToken: token };
    const mail = reminderEmail({
      business: { name: b.name, bankDetails: b.bankDetails, email: b.email, phone: b.phone },
      invoice: { number: inv.number, kindLabel: KIND_LABEL[inv.kind], customerName: inv.customer.name, dueDate: inv.dueDate!, total: toNum(inv.total), amountPaid: toNum(inv.amountPaid), irn: inv.irn },
      due, today: todayISO(), payLink: token && b.payProvider !== "none" ? payUrl(token) : undefined,
    });
    const pdf = await invoicePdf(b, withLink);
    await sendMail({ to, replyTo: b.email || undefined, subject: mail.subject, text: mail.text, attachments: [{ filename: `${inv.number}.pdf`, content: Buffer.from(pdf), contentType: "application/pdf" }] });
    await db.update(schema.invoiceReminders).set({ status: "sent" }).where(eq(schema.invoiceReminders.id, claim.id));
    await audit({ action: "invoice.reminder_sent", userId, businessId: b.id, target: inv.id, meta: { number: inv.number, day, auto: userId === null } });
    return { ok: true, message: `Reminder sent to ${to}.` };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await db.update(schema.invoiceReminders).set({ status: "failed", error: msg }).where(eq(schema.invoiceReminders.id, claim.id));
    console.error("reminder failed", inv.id, msg);
    return { ok: false, message: `The reminder was not sent: ${msg}` };
  }
}

/** "Send reminder now" on the invoice page. */
export async function sendReminderNow(b: Business, inv: Invoice, userId: string) {
  if (!mailConfigured()) return { ok: false, message: "Email is not set up on this server, so reminders can't be sent." };
  const why = reminderBlocker(b, inv, false);
  if (why) return { ok: false, message: why };
  const [recent] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.invoiceReminders)
    .where(and(eq(schema.invoiceReminders.invoiceId, inv.id), ne(schema.invoiceReminders.status, "failed"), gt(schema.invoiceReminders.createdAt, new Date(Date.now() - 10 * 60_000))));
  if (recent.n > 0) return { ok: false, message: "A reminder for this invoice went out a few minutes ago. Give the customer a moment." };
  return sendReminder(b, inv, null, userId);
}

/** The daily run, for every business with reminders on. */
export async function runReminders(today = todayISO()) {
  const out = { businesses: 0, sent: 0, failed: 0, skipped: 0, mail: mailConfigured() };
  if (!out.mail) return out;
  const businesses = await db.select().from(schema.businesses).where(eq(schema.businesses.remindersOn, true));
  for (const b of businesses) {
    if (!hasModule(b, "reminders")) continue;
    out.businesses++;
    const days = (b.reminderDays ?? []).filter((d) => Number.isInteger(d));
    if (!days.length) continue;
    const invs = await db.select().from(schema.invoices).where(and(
      eq(schema.invoices.businessId, b.id), inArray(schema.invoices.nrsStatus, ["signed", "transmitted"]), ne(schema.invoices.kind, "credit"),
      ne(schema.invoices.paymentStatus, "PAID"), isNotNull(schema.invoices.dueDate), eq(schema.invoices.remindersPaused, false), eq(schema.invoices.example, false),
    )).limit(2000);
    let sentHere = 0;
    for (const inv of invs) {
      if (sentHere >= PER_BUSINESS_PER_RUN) break;
      if (reminderBlocker(b, inv, true)) { out.skipped++; continue; }
      const step = stepToSend(inv.dueDate!, today, days, toHistory(await reminderHistory(b.id, inv.id)));
      if (step === null) { out.skipped++; continue; }
      const r = await sendReminder(b, inv, step, null);
      if (r.ok) { out.sent++; sentHere++; } else out.failed++;
    }
  }
  return out;
}
