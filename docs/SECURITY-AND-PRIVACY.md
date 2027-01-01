# FarmTrace security and data protection

This document lists the security and privacy controls built into FarmTrace and how they map to the **Nigeria Data Protection Act 2023 (NDPA)**, the NDPC's **General Application and Implementation Directive (GAID)** and the **EU/UK GDPR**. It ends with the steps the operator of a deployment still has to take. Software alone can't make an organisation compliant.

> This is an engineering summary, not legal advice. Have the Privacy Policy, Terms and your registration status reviewed by a data protection lawyer or a licensed Data Protection Compliance Organisation (DPCO) before launch.

## Roles

| Data | FarmTrace's role | Who decides |
|---|---|---|
| Accounts: name, email, password hash, sessions, audit log, consent record | **Controller** | The FarmTrace operator |
| Business records: customers, suppliers, staff and payroll, invoices, books | **Processor** | Each business (the controller) |

The processor terms are in `/terms#dpa`. They cover acting only on instructions, confidentiality, security, sub-processors, cross-border transfers, helping with data subject requests, breach notice within 48 hours, deletion at the end of the service, and audits.

## Controls in the code

### Authentication and sessions (`src/lib/auth.ts`, `src/app/(auth)/actions.ts`)
- Passwords are hashed with bcrypt (cost 12). The policy is at least 12 characters and at most 72 bytes, rejects common passwords, and rejects passwords built from the email or name (NIST SP 800-63B).
- Rate limits are stored in the database, so they hold across serverless instances: 5 failed sign-ins per email in 15 minutes locks that email, 30 attempts per network in 15 minutes are allowed, and 10 sign-ups per network per hour. The email limit applies whether or not the account exists. Unknown emails are checked against a dummy bcrypt hash, so response timing doesn't reveal which accounts exist.
- The session cookie is `__Host-ft_session`, with HttpOnly, Secure, SameSite=Lax and Path=/. It holds a random 256-bit token, and only its SHA-256 is stored.
- Sessions end after 12 hours idle and 14 days in any case. A fresh token is issued at every sign-in.
- **Two-factor sign-in** (`src/lib/totp.ts`, `src/lib/mfa.ts`): time-based codes from an authenticator app (RFC 6238, 6 digits, 30 seconds, one step of clock drift). The key is a 160-bit random secret sealed with AES-256-GCM; it only becomes active after the person enters a working code. Each code works once (the last accepted time step is stored and updated conditionally, so two racing requests can't both use it).
  - After the password, a 10-minute challenge is stored (only the SHA-256 of its token) and its token sits in an HttpOnly cookie limited to `/login`. No session exists until the code is right. 5 wrong codes end the challenge; 10 per person in 15 minutes block further tries across challenges.
  - Ten single-use recovery codes (50 random bits each) are shown once and stored only as SHA-256 hashes. Using one is logged and the person is told how many are left. New codes need a current code. Turning two-factor off needs the password and a code.
  - Turning it on signs out every other device. An owner can require it for a whole business; `requireBusiness` enforces this for every page, action and download, and members can't turn it off while they belong to such a business.
- **Password reset and email confirmation** (`src/lib/email-tokens.ts`): links carry a 256-bit random token; only its SHA-256 is stored. Reset links last 30 minutes, confirmation links 3 days; each works once (checked and spent in one conditional update), and asking for a new one cancels the old. "Forgot password" gives the same answer whether or not the email has an account, and is limited to 3 emails per address and 10 requests per network an hour. A reset signs out every device, clears any lockout, confirms the email address and emails a change notice. Two-factor sign-in still applies after a reset. Link pages are `no-store` and `no-referrer`, and confirming needs a button press so mail scanners can't confirm by opening the link. Used and expired tokens are deleted by the daily clean-up.
- A password change signs out every other device. People can see their devices and sign them out remotely on `/account`.
- Server actions get Next.js's built-in Origin check against CSRF. `serverActions.allowedOrigins` is pinned to `APP_URL`.

### Authorisation
- Every page, route and action calls `requireBusiness(role)`. Every query is scoped by `business_id`, and record ids from the browser are always checked against the active business.
- Owners alone change setup, NRS credentials, the team, and business deletion.
- **Modules** (`src/lib/modules.ts`, `src/lib/module-guard.ts`): a module that is switched off is enforced on the server, not just hidden. The app layout refuses its pages (the middleware passes the path in `x-pathname`), its server actions call `requireModule`, its downloads answer 404, the pay page and checkout refuse new payments, and the reminder job skips the business. Payments already under way are still recorded when the provider confirms them, so no money goes unrecorded.
- **Closed periods** (`assertOpen` and `removeJournals` in `src/lib/posting.ts`): when an owner sets a lock date, every posting and journal deletion dated on or before it is refused, whichever book, invoice, payroll, bank or tax action caused it, and book actions check dates too. Only filing a VAT return is exempt, because it only moves VAT between its two accounts. Changing the lock date is audited with the old and new dates.

### Browser hardening (`src/middleware.ts`, `next.config.ts`)
- The Content Security Policy uses a per-request nonce with `'strict-dynamic'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'` and `form-action 'self'`. Only scripts Next.js renders can run.
- Other headers: HSTS (2 years, preload), X-Content-Type-Options, X-Frame-Options DENY, Referrer-Policy, a Permissions-Policy that disables camera, microphone, geolocation, payment and FLoC/Topics, COOP and CORP.
- Signed-in pages send `Cache-Control: private, no-store`. The `X-Powered-By` header is removed.
- Fonts are self-hosted, so no Google Fonts call sends visitors' IP addresses to a third party.

### Data handling
- NRS API keys are encrypted with AES-256-GCM using `ENCRYPTION_KEY`, are never sent to the browser, and are redacted from the NRS call log.
- SSRF guard (`src/lib/net.ts`): NRS and APP URLs must use https and resolve only to public addresses. This is checked when settings are saved and again before each call, and redirects are refused.
- CSV exports prefix cells starting with `= + - @` (formula injection).
- Bank statement imports: the browser preview is for display only. The server re-reads the raw CSV (capped at 900 KB and 5,000 lines) with the column choice rebuilt from known keys and bounded integers. Statement lines are business records (they can name customers and suppliers), are included in the business archive and are deleted with the business.
- Online payments (`src/lib/payments/`):
  - Payment links use 192-bit random tokens, can be turned off at any time, and only work for signed, unpaid invoices. The public page shows only the business name, invoice number, dates and amounts, never the customer's details. It is `no-store`, `noindex` and `no-referrer`, and only it may submit forms to the two checkout hosts (CSP `form-action`).
  - A payment counts only after a server-to-server check with the provider (`verify`); the reference, currency (NGN) and amount must match what was asked for. Browser return parameters are never trusted.
  - Webhooks are matched to a payment by reference, then checked with that business's keys: Paystack by HMAC-SHA512 over the raw body, Flutterwave by the secret hash, both compared in constant time. Bodies over 64 KB are refused.
  - Recording is idempotent: the payment and invoice rows are locked, so a webhook and a customer return arriving together post once.
  - Checkout attempts are rate-limited per IP and per link; re-checks from the return page are capped per payment.
  - Secret keys are encrypted like NRS keys, shown only by their last four characters, never exported, and dropped when the provider is changed. Card details never touch FarmTrace: customers pay on the provider's page.
- Staff payroll (`src/lib/payroll.ts`): only owners and accountants can open payroll pages, downloads or actions; viewers see a notice and the sidebar link is hidden. TINs, RSA PINs, NHF numbers and bank details are sealed with AES-256-GCM, never sent back to the browser in full (the form shows the last four characters), and blank form fields keep the saved value. Payslips and schedules are served `private, no-store`, and every download, email, approval and payment is in the audit log. Approved payroll lines keep the figures as calculated, so payslips don't change later. Employees who have been paid can't be deleted (tax and pension records must be kept for six years); a leaving date takes them off future payrolls. In the business archive, identifiers are decrypted so the data can move to another system.
- Payment reminders (`src/lib/reminders.ts`): the daily job is protected by `CRON_SECRET` (constant-time check). Each scheduled step is claimed with a database row under a unique index before the email is sent, so overlapping runs cannot send it twice. Reminders go only to the customer email on the invoice, at most one every two days per invoice, and at most 100 per business per run. "Send reminder now" is limited per business and refused within ten minutes of the last one. The history stores the date, recipient and amount; it is part of the business archive and is deleted with the business.
- Logo uploads are checked by their file signature (PNG or JPEG), not by the type the browser declares, and are capped at 150 KB.
- Database errors are replaced with plain messages before they reach the screen (`publicMessage`), so SQL and table names don't leak.
- IP addresses are stored only as keyed HMAC hashes (data minimisation).

### Accountability
- The audit log (`audit_logs`) records sign-ins, failures and lockouts, sign-outs, password changes, consent, team changes, NRS credential changes, invoice signing, transmission, deletion and emails, exports, and account and business deletions, password resets and email confirmations, module changes, lock-date changes, VAT and withholding tax filings and payments, and payroll actions. Owners see the business log on `/account`.

## Data subject rights (NDPA 2023; GDPR arts. 12–22)

| Right | How it works in FarmTrace |
|---|---|
| Be informed | `/privacy`, linked from sign-up, sign-in, the footer and the cookie notice |
| Access and portability | `/account/export` gives the person's data as JSON. `/account/export-business` gives the owner a full archive of the books. Each book also exports to CSV |
| Rectification | Edit your name on `/account`. Business records are edited in the books |
| Erasure | Close your account on `/account`, or delete a business. Only-member businesses are erased with all their records, and audit entries are unlinked from the person |
| Withdraw consent | Close the account. An updated policy version must be re-accepted at `/consent` |
| Object or restrict | By email to `PRIVACY_EMAIL`. The policy promises a reply within 30 days |
| Complain | NDPC, EU supervisory authorities and the UK ICO, all named in the policy |

## Consent and cookies
- At sign-up and on invitation, people confirm they are 18 or older and accept the Terms and Privacy Policy. The accepted `POLICY_VERSION` and time are stored on the user.
- To make people accept an updated policy, bump `POLICY_VERSION` in `src/lib/brand.ts`. Everyone is then sent to `/consent` on their next visit.
- Cookies are strictly necessary (session) or preferences (theme, notice dismissed). There are no analytics, advertising or third-party cookies, so no consent banner is needed. An information-only notice is shown.

## Retention (`src/lib/privacy.ts`)

| Data | Period |
|---|---|
| Sessions | 12 h idle, 14 days absolute |
| Sign-in attempts | 24 h |
| Used or expired invitations | 30 days |
| Password reset and email confirmation links | Deleted once used or expired (30 minutes and 3 days) |
| Audit log | `AUDIT_RETENTION_DAYS` (default 730) |
| Accounts | Until closed |
| Business records | Until the owner deletes them (Nigerian tax law: keep at least 6 years) |

The clean-up runs daily through Vercel Cron (`vercel.json`, which calls `/api/cron/purge` with `CRON_SECRET`), or by hand with `npm run db:purge`.

## Operator checklist (things the code can't do for you)

1. **NDPC registration.** Work out whether you are a data controller or processor of major importance under the NDPA and GAID, and if so register with the Nigeria Data Protection Commission and pay the fee. Put the number in `NDPC_REGISTRATION`.
2. **Data Protection Officer.** Appoint a DPO. Point `PRIVACY_EMAIL` at a monitored inbox.
3. **Compliance audit returns.** Where they apply to you, file annual audit returns with the NDPC through a licensed DPCO.
4. **Data processing agreements.** Sign the DPAs with Vercel and Neon, and with your SMTP provider. Businesses that turn on online payments contract with Paystack or Flutterwave directly; they are the business's own processors, named in `/privacy`. Keep the list of sub-processors in `/privacy` up to date.
5. **Cross-border transfers.** Choose the Neon region on purpose and set `DATA_REGION`. Document the transfer basis: adequacy, or standard contractual clauses or another safeguard the NDPA accepts. For EU users, use the EU SCCs, plus the UK Addendum for UK users.
6. **DPIA.** Run a data protection impact assessment. Payroll and customer data processed at scale may need one.
7. **Breach response.** Write a short plan: who decides, how to contain a breach, notifying the NDPC within 72 hours, notifying affected businesses and people, and keeping a record. The Terms promise businesses notice within 48 hours.
8. **Legal review.** Fill in `LEGAL_ENTITY` and `LEGAL_ADDRESS`, and have counsel review `/privacy` and `/terms`.
9. **Secrets.** Generate `ENCRYPTION_KEY` and `CRON_SECRET` with a CSPRNG, store them only in Vercel's environment settings, and rotate them if they are exposed. Rotating `ENCRYPTION_KEY` means businesses re-enter their NRS credentials.
10. **Platform settings.** Turn on Vercel deployment protection for preview builds, and require two-factor authentication on GitHub, Vercel and Neon. Use Neon's pooled connection over TLS (already enforced: `rejectUnauthorized: true`).
11. **Staff training.** Anyone with production database access should be trained and bound by confidentiality. Keep that access to a minimum.

## Ideas for later
- Passkeys (WebAuthn) as a second factor or a password replacement.
- Email verification at sign-up, and self-service password reset by email.
- Field-level encryption for bank details and staff pay.
- Alerting on lockouts and unusual exports.
