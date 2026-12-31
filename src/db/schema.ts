import { sql } from "drizzle-orm";
import {
  pgTable, uuid, text, timestamp, boolean, integer, numeric, date, jsonb, pgEnum, primaryKey, uniqueIndex, index,
} from "drizzle-orm/pg-core";

const money = (name: string) => numeric(name, { precision: 16, scale: 2, mode: "number" });
const qty = (name: string) => numeric(name, { precision: 16, scale: 3, mode: "number" });
const id = () => uuid("id").primaryKey().defaultRandom();
const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const biz = () => uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" });

export const roleEnum = pgEnum("role", ["owner", "accountant", "viewer"]);
export const accountTypeEnum = pgEnum("account_type", ["asset", "liability", "equity", "income", "expense"]);

/* ---------- people and businesses ---------- */
export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  /** Policy version the person accepted and when (proof of consent under the NDPA 2023 and GDPR art. 7). */
  termsVersion: text("terms_version").notNull().default(""),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
  /** Consecutive failed sign-ins and the lockout they trigger. */
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  /** Two-factor sign-in (TOTP). Secrets are AES-GCM sealed; recovery codes are stored only as SHA-256 hashes. */
  totpSecret: text("totp_secret").notNull().default(""),
  totpPending: text("totp_pending").notNull().default(""),
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  /** Time step of the last accepted code, so a code can't be used twice. */
  totpLastStep: integer("totp_last_step").notNull().default(0),
  recoveryCodes: jsonb("recovery_codes").$type<string[]>().notNull().default([]),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  createdAt: created(),
}, (t) => [uniqueIndex("users_email_idx").on(t.email)]);

/** Single-use links sent by email: password reset and email verification. Only a SHA-256 hash of the token is stored. */
export const userTokens = pgTable("user_tokens", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  purpose: text("purpose").notNull(), // reset | verify
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: created(),
}, (t) => [uniqueIndex("user_tokens_hash_idx").on(t.tokenHash), index("user_tokens_user_idx").on(t.userId, t.purpose)]);

export const businesses = pgTable("businesses", {
  id: id(),
  name: text("name").notNull(),
  tin: text("tin").notNull().default(""),
  description: text("description").notNull().default(""),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  street: text("street").notNull().default(""),
  city: text("city").notNull().default(""),
  state: text("state").notNull().default(""),
  postalCode: text("postal_code").notNull().default(""),
  country: text("country").notNull().default("NG"),
  nrsBusinessId: text("nrs_business_id").notNull().default(""),
  nrsServiceId: text("nrs_service_id").notNull().default(""),
  vatRate: numeric("vat_rate", { precision: 5, scale: 2, mode: "number" }).notNull().default(7.5),
  invPrefix: text("inv_prefix").notNull().default("INV"),
  crnPrefix: text("crn_prefix").notNull().default("CRN"),
  dbnPrefix: text("dbn_prefix").notNull().default("DBN"),
  codeInvoice: text("code_invoice").notNull().default("380"),
  codeCredit: text("code_credit").notNull().default("381"),
  codeDebit: text("code_debit").notNull().default("384"),
  brandColor: text("brand_color").notNull().default("#1D5A3E"),
  logo: text("logo").notNull().default(""),
  bankDetails: text("bank_details").notNull().default(""),
  terms: text("terms").notNull().default("Payment due within 30 days of invoice date."),
  cashOpening: money("cash_opening").notNull().default(0),
  cashOpeningDate: date("cash_opening_date"),
  pettyFloat: money("petty_float").notNull().default(0),
  /* NRS connection: provider name plus AES-GCM encrypted JSON of credentials */
  nrsProvider: text("nrs_provider").notNull().default("sandbox"),
  nrsCredentials: text("nrs_credentials").notNull().default(""),
  /* Online payments: none | sandbox | paystack | flutterwave, plus AES-GCM encrypted JSON of keys */
  payProvider: text("pay_provider").notNull().default("none"),
  payCredentials: text("pay_credentials").notNull().default(""),
  /** Rates for staff payroll; see src/lib/payroll-math.ts for the defaults and the law behind them. */
  payrollSettings: jsonb("payroll_settings").$type<import("@/lib/payroll-math").PayrollSettings>(),
  /* Payment reminders: emailed to customers on these days relative to the due date (negative = before) */
  /** Month the financial year starts in (1 = January). Used by reports and the dashboard; PAYE stays on the calendar year. */
  fyStartMonth: integer("fy_start_month").notNull().default(1),
  /** Books are closed up to and including this date: nothing dated on or before it can be added, changed or deleted. */
  lockDate: date("lock_date"),
  /** Feature modules switched on for this business (see src/lib/modules.ts). */
  modules: jsonb("modules").$type<string[]>().notNull().default(["petty", "inventory", "wages", "assets", "reports", "invoicing"]),
  remindersOn: boolean("reminders_on").notNull().default(false),
  reminderDays: jsonb("reminder_days").$type<number[]>().notNull().default([-3, 0, 7, 30]),
  /** When on, every member must use two-factor sign-in to open this business. */
  require2fa: boolean("require_2fa").notNull().default(false),
  createdAt: created(),
});

export const memberships = pgTable("memberships", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  businessId: biz(),
  role: roleEnum("role").notNull(),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.userId, t.businessId] })]);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // sha256 of the cookie token
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  businessId: uuid("business_id").references(() => businesses.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** For the idle timeout. Updated at most every few minutes. */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  /** Shown on the account page so people can spot sessions they don't recognise. The IP is stored only as a keyed hash. */
  userAgent: text("user_agent").notNull().default(""),
  ipHash: text("ip_hash").notNull().default(""),
  createdAt: created(),
}, (t) => [index("sessions_user_idx").on(t.userId), index("sessions_exp_idx").on(t.expiresAt)]);

/** A password check passed and the second factor is still owed. The cookie holds the token; only its hash is stored. */
export const loginChallenges = pgTable("login_challenges", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: created(),
}, (t) => [index("login_challenges_user_idx").on(t.userId)]);

/** Sign-in and sign-up attempts, keyed by a hash of the email or IP, for rate limiting. Purged after a day. */
export const authAttempts = pgTable("auth_attempts", {
  id: id(),
  key: text("key").notNull(),
  ok: boolean("ok").notNull().default(false),
  createdAt: created(),
}, (t) => [index("auth_attempts_key_idx").on(t.key, t.createdAt)]);

/** Who did what and when, for security investigations and accountability (NDPA 2023 accountability duty, GDPR art. 5(2)). */
export const auditLogs = pgTable("audit_logs", {
  id: id(),
  businessId: uuid("business_id").references(() => businesses.id, { onDelete: "set null" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  target: text("target").notNull().default(""),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  ipHash: text("ip_hash").notNull().default(""),
  createdAt: created(),
}, (t) => [index("audit_biz_idx").on(t.businessId, t.createdAt), index("audit_user_idx").on(t.userId, t.createdAt)]);

export const invites = pgTable("invites", {
  id: id(),
  businessId: biz(),
  email: text("email").notNull(),
  role: roleEnum("role").notNull(),
  tokenHash: text("token_hash").notNull(),
  invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: created(),
});

/* ---------- double-entry core ---------- */
export const accounts = pgTable("accounts", {
  id: id(),
  businessId: biz(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  type: accountTypeEnum("type").notNull(),
  system: boolean("system").notNull().default(false),
}, (t) => [uniqueIndex("accounts_code_idx").on(t.businessId, t.code)]);

export const journalEntries = pgTable("journal_entries", {
  id: id(),
  businessId: biz(),
  date: date("date").notNull(),
  memo: text("memo").notNull().default(""),
  sourceType: text("source_type").notNull(),
  sourceId: text("source_id").notNull(),
  createdAt: created(),
}, (t) => [index("je_source_idx").on(t.businessId, t.sourceType, t.sourceId), index("je_date_idx").on(t.businessId, t.date)]);

export const journalLines = pgTable("journal_lines", {
  id: id(),
  entryId: uuid("entry_id").notNull().references(() => journalEntries.id, { onDelete: "cascade" }),
  accountId: uuid("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  debit: money("debit").notNull().default(0),
  credit: money("credit").notNull().default(0),
}, (t) => [index("jl_entry_idx").on(t.entryId), index("jl_account_idx").on(t.accountId)]);

/* ---------- the nine books ---------- */
const bookCols = () => ({
  id: id(),
  businessId: biz(),
  example: boolean("example").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
});
/** Rows generated by another record (a sale paid in cash creates a cash book line) carry its type and id. */
const linked = () => ({ sourceType: text("source_type"), sourceId: text("source_id") });

export const cashEntries = pgTable("cash_entries", {
  ...bookCols(), ...linked(),
  date: date("date").notNull(),
  description: text("description").notNull(),
  ref: text("ref").notNull().default(""),
  moneyIn: money("money_in").notNull().default(0),
  moneyOut: money("money_out").notNull().default(0),
  accountId: uuid("account_id").references(() => accounts.id),
}, (t) => [index("cash_biz_date_idx").on(t.businessId, t.date)]);

export const sales = pgTable("sales", {
  ...bookCols(),
  date: date("date").notNull(),
  customer: text("customer").notNull(),
  product: text("product").notNull(),
  quantity: qty("quantity").notNull(),
  unitPrice: money("unit_price").notNull(),
  vat: money("vat").notNull().default(0),
  paymentStatus: text("payment_status").notNull().default("Cash"),
  /** Withholding tax the customer deducted (their credit note counts against our income tax). */
  whtType: text("wht_type").notNull().default("None"),
  invoiceId: uuid("invoice_id"),
}, (t) => [index("sales_biz_date_idx").on(t.businessId, t.date)]);

export const purchases = pgTable("purchases", {
  ...bookCols(),
  date: date("date").notNull(),
  supplier: text("supplier").notNull(),
  item: text("item").notNull(),
  quantity: qty("quantity").notNull(),
  unitCost: money("unit_cost").notNull(),
  vat: money("vat").notNull().default(0),
  paymentStatus: text("payment_status").notNull().default("Bank transfer"),
  /** Withholding tax we deducted from the supplier and owe the NRS. */
  whtType: text("wht_type").notNull().default("None"),
}, (t) => [index("purch_biz_date_idx").on(t.businessId, t.date)]);

/** A filed monthly VAT return. Filing offsets input VAT against output VAT in the ledger; payment is a cash entry. */
export const vatReturns = pgTable("vat_returns", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  period: text("period").notNull(), // YYYY-MM
  output: money("output").notNull(),
  input: money("input").notNull(),
  creditBroughtForward: money("credit_bf").notNull().default(0),
  payable: money("payable").notNull(),
  creditCarriedForward: money("credit_cf").notNull().default(0),
  reference: text("reference").notNull().default(""),
  filedBy: uuid("filed_by").references(() => users.id, { onDelete: "set null" }),
  filedAt: timestamp("filed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("vat_returns_biz_period_idx").on(t.businessId, t.period)]);

export const pettyCash = pgTable("petty_cash", {
  ...bookCols(),
  date: date("date").notNull(),
  description: text("description").notNull(),
  voucher: text("voucher").notNull().default(""),
  topUp: money("top_up").notNull().default(0),
  amountOut: money("amount_out").notNull().default(0),
  accountId: uuid("account_id").references(() => accounts.id),
});

export const inventory = pgTable("inventory", {
  ...bookCols(),
  date: date("date").notNull(),
  item: text("item").notNull(),
  type: text("type").notNull().default("Input"),
  unit: text("unit").notNull().default(""),
  qtyIn: qty("qty_in").notNull().default(0),
  qtyOut: qty("qty_out").notNull().default(0),
  notes: text("notes").notNull().default(""),
});

export const payroll = pgTable("payroll", {
  ...bookCols(),
  date: date("date").notNull(),
  staffName: text("staff_name").notNull(),
  role: text("role").notNull().default(""),
  daysWorked: qty("days_worked").notNull(),
  rate: money("rate").notNull(),
  method: text("method").notNull().default("Cash"),
});

export const assets = pgTable("assets", {
  ...bookCols(),
  date: date("date").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  cost: money("cost").notNull(),
  lifeYears: numeric("life_years", { precision: 6, scale: 2, mode: "number" }).notNull(),
  paidFromCash: boolean("paid_from_cash").notNull().default(false),
});

export const parties = pgTable("parties", {
  ...bookCols(), ...linked(),
  kind: text("kind").notNull(), // Debtor | Creditor
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  amount: money("amount").notNull(),
  paid: money("paid").notNull().default(0),
  date: date("date").notNull(),
  dueDate: date("due_date"),
  /** Counter account for entries typed in by hand (opening balance, or a sale or expense not in another book). */
  accountId: uuid("account_id").references(() => accounts.id),
});

/* ---------- bank reconciliation ---------- */

/** One imported bank statement file. */
export const bankStatements = pgTable("bank_statements", {
  id: id(),
  businessId: biz(),
  filename: text("filename").notNull().default(""),
  fromDate: date("from_date"),
  toDate: date("to_date"),
  lineCount: integer("line_count").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  importedBy: uuid("imported_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
});

/** A line from a bank statement. Amount is signed: positive money in, negative money out. */
export const bankLines = pgTable("bank_lines", {
  id: id(),
  businessId: biz(),
  statementId: uuid("statement_id").notNull().references(() => bankStatements.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  description: text("description").notNull().default(""),
  reference: text("reference").notNull().default(""),
  amount: money("amount").notNull(),
  /** Running balance from the statement, when it has one. */
  balance: money("balance"),
  /** Position in the file, to keep the bank's order within a day. */
  seq: integer("seq").notNull().default(0),
  /** Hash of date, amount, text and occurrence, so overlapping statements don't import twice. */
  fingerprint: text("fingerprint").notNull(),
  cashEntryId: uuid("cash_entry_id").references(() => cashEntries.id, { onDelete: "set null" }),
  /** The record that generated the matched cash line, so the match survives that line being rewritten. */
  matchedSourceType: text("matched_source_type"),
  matchedSourceId: text("matched_source_id"),
  ignored: boolean("ignored").notNull().default(false),
  matchedBy: uuid("matched_by").references(() => users.id, { onDelete: "set null" }),
  matchedAt: timestamp("matched_at", { withTimezone: true }),
  createdAt: created(),
}, (t) => [
  uniqueIndex("bank_lines_fp_idx").on(t.businessId, t.fingerprint),
  uniqueIndex("bank_lines_cash_idx").on(t.cashEntryId),
  index("bank_lines_date_idx").on(t.businessId, t.date),
]);

/** A finished reconciliation: the statement and the cash book agreed at this date. */
export const bankReconciliations = pgTable("bank_reconciliations", {
  id: id(),
  businessId: biz(),
  asAt: date("as_at").notNull(),
  statementBalance: money("statement_balance").notNull(),
  bookBalance: money("book_balance").notNull(),
  depositsInTransit: money("deposits_in_transit").notNull().default(0),
  unpresentedPayments: money("unpresented_payments").notNull().default(0),
  notes: text("notes").notNull().default(""),
  completedBy: uuid("completed_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
}, (t) => [index("bank_rec_biz_idx").on(t.businessId, t.asAt)]);

/* ---------- invoicing ---------- */
export const customers = pgTable("customers", {
  id: id(),
  businessId: biz(),
  name: text("name").notNull(),
  tin: text("tin").notNull().default(""),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  street: text("street").notNull().default(""),
  city: text("city").notNull().default(""),
  postalCode: text("postal_code").notNull().default(""),
  country: text("country").notNull().default("NG"),
  createdAt: created(),
}, (t) => [uniqueIndex("customers_name_idx").on(t.businessId, t.name)]);

export const items = pgTable("items", {
  id: id(),
  businessId: biz(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  hsCode: text("hs_code").notNull().default(""),
  category: text("category").notNull().default(""),
  unit: text("unit").notNull().default("EA"),
  price: money("price").notNull().default(0),
  taxCategory: text("tax_category").notNull().default("STANDARD_VAT"),
  createdAt: created(),
}, (t) => [uniqueIndex("items_name_idx").on(t.businessId, t.name)]);

export type InvoiceLine = {
  name: string; description: string; hsCode: string; category: string;
  quantity: number; unit: string; price: number; discount: number; taxCategory: string;
};
export type PartySnapshot = {
  name: string; tin: string; email: string; phone: string; street: string; city: string; postalCode: string; country: string;
};

export const invoices = pgTable("invoices", {
  id: id(),
  businessId: biz(),
  kind: text("kind").notNull().default("invoice"), // invoice | credit | debit
  transactionType: text("transaction_type").notNull().default("B2B"), // B2B | B2G | B2C
  number: text("number").notNull(),
  issueDate: date("issue_date").notNull(),
  issueTime: text("issue_time").notNull().default("00:00:00"),
  dueDate: date("due_date"),
  paymentMeans: text("payment_means").notNull().default("30"),
  paymentStatus: text("payment_status").notNull().default("PENDING"), // PENDING | PARTIAL | PAID
  amountPaid: money("amount_paid").notNull().default(0),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  customer: jsonb("customer").$type<PartySnapshot>().notNull(),
  lines: jsonb("lines").$type<InvoiceLine[]>().notNull(),
  note: text("note").notNull().default(""),
  refIrn: text("ref_irn").notNull().default(""),
  refDate: date("ref_date"),
  subtotal: money("subtotal").notNull().default(0),
  taxTotal: money("tax_total").notNull().default(0),
  total: money("total").notNull().default(0),
  irn: text("irn").notNull().default(""),
  nrsStatus: text("nrs_status").notNull().default("draft"), // draft | validated | signed | transmitted | failed
  nrsProvider: text("nrs_provider").notNull().default(""),
  nrsSimulated: boolean("nrs_simulated").notNull().default(false),
  nrsCsid: text("nrs_csid").notNull().default(""),
  nrsQr: text("nrs_qr").notNull().default(""),
  nrsErrors: jsonb("nrs_errors").$type<string[]>().notNull().default([]),
  nrsSignedAt: timestamp("nrs_signed_at", { withTimezone: true }),
  nrsTransmittedAt: timestamp("nrs_transmitted_at", { withTimezone: true }),
  postedAt: timestamp("posted_at", { withTimezone: true }),
  emailedAt: timestamp("emailed_at", { withTimezone: true }),
  /** Unguessable token in the public payment link; empty when the link is off. */
  payToken: text("pay_token"),
  remindersPaused: boolean("reminders_paused").notNull().default(false),
  example: boolean("example").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("invoices_number_idx").on(t.businessId, t.number), index("invoices_date_idx").on(t.businessId, t.issueDate), uniqueIndex("invoices_pay_token_idx").on(t.payToken)]);

/**
 * Online payment attempts against an invoice. A row is created when the customer starts checkout and is
 * marked paid only after the provider confirms it in a server-to-server check, never from browser data alone.
 * No card details are stored: only amounts, the channel (card, transfer, USSD) and the provider's reference.
 */
export const payments = pgTable("payments", {
  id: id(),
  businessId: biz(),
  invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
  provider: text("provider").notNull(), // sandbox | paystack | flutterwave
  reference: text("reference").notNull(),
  status: text("status").notNull().default("pending"), // pending | paid | failed | review
  amount: money("amount").notNull(), // amount asked for, in naira
  paidAmount: money("paid_amount"),
  fee: money("fee").notNull().default(0),
  currency: text("currency").notNull().default("NGN"),
  channel: text("channel").notNull().default(""),
  payerEmail: text("payer_email").notNull().default(""),
  note: text("note").notNull().default(""),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  recordedAt: timestamp("recorded_at", { withTimezone: true }),
  createdAt: created(),
}, (t) => [uniqueIndex("payments_reference_idx").on(t.provider, t.reference), index("payments_invoice_idx").on(t.businessId, t.invoiceId)]);

export const nrsLogs = pgTable("nrs_logs", {
  id: id(),
  businessId: biz(),
  invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  action: text("action").notNull(),
  ok: boolean("ok").notNull(),
  httpStatus: integer("http_status"),
  request: jsonb("request"),
  response: jsonb("response"),
  durationMs: integer("duration_ms"),
  createdAt: created(),
}, (t) => [index("nrs_logs_inv_idx").on(t.invoiceId)]);

/**
 * Reminder emails sent (or tried) for an invoice. A row is claimed as "sending" before the email goes out,
 * and the partial unique index means each scheduled step can only be claimed once, even if two runs overlap.
 */
export const invoiceReminders = pgTable("invoice_reminders", {
  id: id(),
  businessId: biz(),
  invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  /** Days from the due date for a scheduled reminder; null for one sent by hand. */
  day: integer("day"),
  status: text("status").notNull().default("sending"), // sending | sent | failed
  sentTo: text("sent_to").notNull().default(""),
  amountDue: money("amount_due").notNull().default(0),
  error: text("error").notNull().default(""),
  sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
}, (t) => [
  uniqueIndex("invoice_reminders_step_idx").on(t.invoiceId, t.day).where(sql`${t.day} is not null and ${t.status} in ('sending', 'sent')`),
  index("invoice_reminders_invoice_idx").on(t.businessId, t.invoiceId),
]);

/* ---------- staff payroll ---------- */

/** Salaried staff. Identifiers and bank details are sealed (AES-256-GCM) in `sensitive`. */
export const employees = pgTable("employees", {
  id: id(),
  businessId: biz(),
  staffId: text("staff_id").notNull().default(""),
  name: text("name").notNull(),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  jobTitle: text("job_title").notNull().default(""),
  /** State of residence: PAYE goes to that state's internal revenue service. */
  taxState: text("tax_state").notNull().default(""),
  startDate: date("start_date"),
  endDate: date("end_date"),
  basic: money("basic").notNull().default(0),
  housing: money("housing").notNull().default(0),
  transport: money("transport").notNull().default(0),
  otherAllowances: money("other_allowances").notNull().default(0),
  annualRent: money("annual_rent").notNull().default(0),
  annualReliefs: money("annual_reliefs").notNull().default(0),
  pension: boolean("pension").notNull().default(true),
  nhf: boolean("nhf").notNull().default(true),
  /** Sealed JSON: { tin, rsaPin, pfa, nhfNumber, bankName, accountNumber, accountName } */
  sensitive: text("sensitive").notNull().default(""),
  createdAt: created(),
}, (t) => [index("employees_biz_idx").on(t.businessId, t.name)]);

/** One payroll per business per month. Status: draft (editable), approved (posted to the books). Paid is shown from the cash book. */
export const payrollRuns = pgTable("payroll_runs", {
  id: id(),
  businessId: biz(),
  period: text("period").notNull(), // YYYY-MM
  payDate: date("pay_date").notNull(),
  status: text("status").notNull().default("draft"),
  settings: jsonb("settings").$type<import("@/lib/payroll-math").PayrollSettings>().notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
}, (t) => [uniqueIndex("payroll_runs_period_idx").on(t.businessId, t.period)]);

/** One employee's pay for a run. Figures are stored as calculated, so payslips never change after approval. */
export const payrollLines = pgTable("payroll_lines", {
  id: id(),
  businessId: biz(),
  runId: uuid("run_id").notNull().references(() => payrollRuns.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  staffId: text("staff_id").notNull().default(""),
  taxState: text("tax_state").notNull().default(""),
  basic: money("basic").notNull().default(0),
  housing: money("housing").notNull().default(0),
  transport: money("transport").notNull().default(0),
  otherAllowances: money("other_allowances").notNull().default(0),
  oneOff: money("one_off").notNull().default(0),
  oneOffNote: text("one_off_note").notNull().default(""),
  otherDeductions: money("other_deductions").notNull().default(0),
  deductionNote: text("deduction_note").notNull().default(""),
  annualRent: money("annual_rent").notNull().default(0),
  annualReliefs: money("annual_reliefs").notNull().default(0),
  pensionOn: boolean("pension_on").notNull().default(true),
  nhfOn: boolean("nhf_on").notNull().default(true),
  gross: money("gross").notNull().default(0),
  pensionEmployee: money("pension_employee").notNull().default(0),
  pensionEmployer: money("pension_employer").notNull().default(0),
  nhf: money("nhf").notNull().default(0),
  rentRelief: money("rent_relief").notNull().default(0),
  chargeable: money("chargeable").notNull().default(0),
  paye: money("paye").notNull().default(0),
  exempt: boolean("exempt").notNull().default(false),
  nsitf: money("nsitf").notNull().default(0),
  net: money("net").notNull().default(0),
  employerCost: money("employer_cost").notNull().default(0),
}, (t) => [uniqueIndex("payroll_lines_emp_idx").on(t.runId, t.employeeId), index("payroll_lines_biz_idx").on(t.businessId, t.employeeId)]);
