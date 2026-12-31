"use server";
import { redirect } from "next/navigation";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { dummyHash, endSession, getCtx, hashPassword, requireUser, revokeSessions, sha256, startSession, verifyPassword } from "@/lib/auth";
import { consumeToken, issueToken, peekToken, tokenUrl } from "@/lib/email-tokens";
import { mailConfigured, sendMail } from "@/lib/mail";
import { seedChart } from "@/lib/accounts";
import { back, str } from "@/lib/flash";
import { APP_NAME, POLICY_VERSION } from "@/lib/brand";
import { checkSecondFactor, currentChallenge, endChallenge, MFA_LIMITS, startChallenge } from "@/lib/mfa";
import { LIMITS, audit, countRecent, ipHash, keyedHash, passwordProblem, recordAttempt } from "@/lib/security";

const emailOk = (e: string) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const TOO_MANY = `Too many sign-in attempts. Wait ${LIMITS.lockMinutes} minutes and try again.`;

async function validInvite(token: string) {
  if (!token || token.length > 100) return null;
  const [inv] = await db.select().from(schema.invites)
    .where(and(eq(schema.invites.tokenHash, sha256(token)), isNull(schema.invites.acceptedAt), gt(schema.invites.expiresAt, new Date()))).limit(1);
  return inv ?? null;
}

export async function signUp(fd: FormData) {
  const name = str(fd, "name").slice(0, 120), email = str(fd, "email").toLowerCase(), password = String(fd.get("password") ?? "");
  const businessName = str(fd, "business").slice(0, 160), token = str(fd, "invite");
  const here = token ? `/invite/${token}` : "/signup";
  const ipKey = "su:" + (await ipHash());
  if ((await countRecent(ipKey, 60)) >= LIMITS.ipSignups) back(here, "err", "Too many new accounts from this network. Try again in an hour.");
  if (!name) back(here, "err", "Add your name.");
  if (!emailOk(email)) back(here, "err", "Enter a valid email address.");
  const weak = passwordProblem(password, email, name);
  if (weak) back(here, "err", weak);
  if (fd.get("consent") !== "on") back(here, "err", "Please confirm you are 18 or older and accept the Terms and Privacy Policy.");
  const invite = await validInvite(token);
  if (token && !invite) back("/signup", "err", "That invitation has expired or was already used. Ask for a new one.");
  if (invite && invite.email.toLowerCase() !== email) back(here, "err", `This invitation is for ${invite.email}. Sign up with that address.`);
  if (!invite && !businessName) back(here, "err", "Add your business name.");
  await recordAttempt(ipKey, true);
  const [exists] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (exists) back("/login", "err", "An account with that email already exists. Sign in instead.");

  const passwordHash = await hashPassword(password);
  const now = new Date();
  const { userId, businessId } = await db.transaction(async (tx) => {
    const [u] = await tx.insert(schema.users).values({ name, email, passwordHash, termsVersion: POLICY_VERSION, termsAcceptedAt: now, passwordChangedAt: now }).returning({ id: schema.users.id });
    if (invite) {
      await tx.insert(schema.memberships).values({ userId: u.id, businessId: invite.businessId, role: invite.role });
      await tx.update(schema.invites).set({ acceptedAt: now }).where(eq(schema.invites.id, invite.id));
      return { userId: u.id, businessId: invite.businessId };
    }
    const [b] = await tx.insert(schema.businesses).values({ name: businessName, email }).returning({ id: schema.businesses.id });
    await tx.insert(schema.memberships).values({ userId: u.id, businessId: b.id, role: "owner" });
    await seedChart(tx, b.id);
    return { userId: u.id, businessId: b.id };
  });
  await audit({ action: "auth.signup", userId, businessId, meta: { policy: POLICY_VERSION, invited: !!invite } });
  if (invite) await audit({ action: "team.joined", userId, businessId, meta: { role: invite.role } });
  else await audit({ action: "business.created", userId, businessId });
  if (invite) await db.update(schema.users).set({ emailVerifiedAt: now }).where(eq(schema.users.id, userId));
  else if (mailConfigured()) { try { await sendVerificationEmail(userId, email, name); } catch (e) { console.error("verification email failed", (e as Error).message); } }
  await startSession(userId, businessId);
  redirect(invite ? "/dashboard" : "/settings?ok=" + encodeURIComponent("Welcome. Add your TIN and NRS details to start e-invoicing."));
}

export async function signIn(fd: FormData) {
  const email = str(fd, "email").toLowerCase().slice(0, 254), password = String(fd.get("password") ?? "").slice(0, 200);
  const ip = await ipHash();
  const ipKey = "ip:" + ip, emailKey = "em:" + keyedHash(email);
  // Per-network and per-email limits. The email limit applies whether or not an account exists, so it reveals nothing.
  if ((await countRecent(ipKey, LIMITS.windowMinutes)) >= LIMITS.ipAttempts) back("/login", "err", TOO_MANY);
  if ((await countRecent(emailKey, LIMITS.lockMinutes, true)) >= LIMITS.emailFailures) back("/login", "err", TOO_MANY);

  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  const ok = u ? await verifyPassword(password, u.passwordHash) : (await verifyPassword(password, await dummyHash()), false);
  await recordAttempt(ipKey, ok);
  if (!ok) {
    await recordAttempt(emailKey, false);
    if (u) {
      const failures = u.failedLogins + 1;
      const locked = failures % LIMITS.emailFailures === 0;
      await db.update(schema.users).set({ failedLogins: failures, lockedUntil: locked ? new Date(Date.now() + LIMITS.lockMinutes * 60_000) : u.lockedUntil }).where(eq(schema.users.id, u.id));
      await audit({ action: locked ? "auth.locked" : "auth.signin_failed", userId: u.id, meta: { failures } });
    }
    back("/login", "err", "That email and password do not match.");
  }
  await db.delete(schema.authAttempts).where(eq(schema.authAttempts.key, emailKey));
  await db.update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, u.id));
  if (u.totpEnabledAt) {
    // Password is right; the session waits for the code from the authenticator app.
    await startChallenge(u.id);
    redirect("/login/verify");
  }
  const businessId = await finishSignIn(u.id);
  redirect(businessId ? "/dashboard" : "/onboarding");
}

/** Creates the session once every factor has been checked. */
async function finishSignIn(userId: string, meta: Record<string, unknown> = {}) {
  const [m] = await db.select({ b: schema.memberships.businessId }).from(schema.memberships).where(eq(schema.memberships.userId, userId)).limit(1);
  await endSession(); // never reuse a session token from before sign-in
  await startSession(userId, m?.b ?? null);
  await audit({ action: "auth.signin", userId, businessId: m?.b ?? null, meta });
  return m?.b ?? null;
}

/** Second step of sign-in: a code from the authenticator app, or a recovery code. */
export async function verifySignIn(fd: FormData) {
  const ch = await currentChallenge();
  if (!ch) { await endChallenge(); back("/login", "err", "That sign-in has expired. Enter your password again."); }
  const [bumped] = await db.update(schema.loginChallenges).set({ attempts: ch.c.attempts + 1 })
    .where(and(eq(schema.loginChallenges.id, ch.c.id), eq(schema.loginChallenges.attempts, ch.c.attempts))).returning({ attempts: schema.loginChallenges.attempts });
  if (!bumped || bumped.attempts > MFA_LIMITS.perChallenge) {
    await endChallenge(ch.c.id);
    back("/login", "err", "Too many wrong codes. Enter your password again.");
  }
  const r = await checkSecondFactor(ch.u.id, str(fd, "code"));
  if (!r.ok) {
    if (r.reason === "limit") { await endChallenge(ch.c.id); back("/login", "err", `Too many wrong codes. Wait ${MFA_LIMITS.windowMinutes} minutes and try again.`); }
    await audit({ action: "auth.mfa_failed", userId: ch.u.id });
    back("/login/verify", "err", "That code is not right. Check the time on your phone is set automatically, or use a recovery code.");
  }
  await endChallenge(ch.c.id);
  const businessId = await finishSignIn(ch.u.id, { factor: r.method });
  if (r.method === "recovery") {
    await audit({ action: "auth.recovery_used", userId: ch.u.id, meta: { left: r.left } });
    back("/account", r.left <= 3 ? "err" : "ok", `You signed in with a recovery code. ${r.left} left. ${r.left <= 3 ? "Make new codes now so you don't get locked out." : "Each code works once."}`);
  }
  redirect(businessId ? "/dashboard" : "/onboarding");
}

export async function cancelSignIn() {
  await endChallenge();
  redirect("/login");
}

export async function signOut() {
  const ctx = await getCtx();
  await endSession();
  if (ctx) await audit({ action: "auth.signout", userId: ctx.user.id, businessId: ctx.business?.id ?? null });
  redirect("/login?ok=" + encodeURIComponent("You are signed out."));
}

/** For people who signed up under an older policy version. */
export async function acceptTerms(fd: FormData) {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  if (fd.get("consent") !== "on") back("/consent", "err", "Please tick the box to continue.");
  await db.update(schema.users).set({ termsVersion: POLICY_VERSION, termsAcceptedAt: new Date() }).where(eq(schema.users.id, ctx.user.id));
  await audit({ action: "auth.consent", userId: ctx.user.id, meta: { policy: POLICY_VERSION } });
  redirect("/dashboard");
}

export async function createBusiness(fd: FormData) {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  const name = str(fd, "business").slice(0, 160);
  if (!name) back("/onboarding", "err", "Add the business name.");
  if (ctx.memberships.filter((m) => m.role === "owner").length >= 25) back("/onboarding", "err", "You already own 25 businesses. Contact support to add more.");
  const id = await db.transaction(async (tx) => {
    const [b] = await tx.insert(schema.businesses).values({ name, email: ctx.user.email }).returning({ id: schema.businesses.id });
    await tx.insert(schema.memberships).values({ userId: ctx.user.id, businessId: b.id, role: "owner" });
    await seedChart(tx, b.id);
    return b.id;
  });
  await db.update(schema.sessions).set({ businessId: id }).where(eq(schema.sessions.id, ctx.sessionId));
  await audit({ action: "business.created", userId: ctx.user.id, businessId: id });
  redirect("/settings?ok=" + encodeURIComponent(`${name} created. Add its TIN and NRS details.`));
}

export async function switchBusiness(fd: FormData) {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  const id = str(fd, "businessId");
  if (!ctx.memberships.some((m) => m.businessId === id)) redirect("/dashboard");
  await db.update(schema.sessions).set({ businessId: id }).where(eq(schema.sessions.id, ctx.sessionId));
  redirect("/dashboard");
}

export async function acceptInvite(fd: FormData) {
  const ctx = await getCtx();
  const token = str(fd, "invite");
  if (!ctx) redirect(`/invite/${encodeURIComponent(token)}`);
  const invite = await validInvite(token);
  if (!invite) back("/dashboard", "err", "That invitation has expired or was already used.");
  if (invite.email.toLowerCase() !== ctx.user.email.toLowerCase()) back(`/invite/${encodeURIComponent(token)}`, "err", `This invitation is for ${invite.email}. Sign in with that account.`);
  await db.insert(schema.memberships).values({ userId: ctx.user.id, businessId: invite.businessId, role: invite.role }).onConflictDoNothing();
  await db.update(schema.invites).set({ acceptedAt: new Date() }).where(eq(schema.invites.id, invite.id));
  await db.update(schema.sessions).set({ businessId: invite.businessId }).where(eq(schema.sessions.id, ctx.sessionId));
  await audit({ action: "team.joined", userId: ctx.user.id, businessId: invite.businessId, meta: { role: invite.role } });
  redirect("/dashboard");
}

/* ---------- forgotten password and email verification ---------- */

const RESET_SENT = "If an account uses that email, we've sent a link to reset the password. It works for 30 minutes. Check your spam folder too.";

/** Always answers the same way, whether or not the email has an account, so the form can't be used to find accounts. */
export async function requestReset(fd: FormData) {
  const email = str(fd, "email").toLowerCase().slice(0, 254);
  if (!emailOk(email)) back("/forgot", "err", "Enter a valid email address.");
  if (!mailConfigured()) back("/forgot", "err", "Password reset by email isn't set up on this server. Ask whoever runs FarmTrace for your business to help.");
  const ipKey = "rs-ip:" + (await ipHash()), emailKey = "rs-em:" + keyedHash(email);
  if ((await countRecent(ipKey, 60)) >= 10 || (await countRecent(emailKey, 60)) >= 3) back("/forgot", "ok", RESET_SENT);
  await recordAttempt(ipKey, true); await recordAttempt(emailKey, true);
  const [u] = await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (u) {
    try {
      const link = tokenUrl("reset", await issueToken(u.id, "reset"));
      await sendMail({ to: email, subject: `Reset your ${APP_NAME} password`, text: `Hello ${u.name},\n\nSomeone asked to reset the password for your ${APP_NAME} account. If it was you, open this link within 30 minutes:\n\n${link}\n\nIf it wasn't you, ignore this email: your password stays the same.\n\n${APP_NAME}` });
      await audit({ action: "auth.reset_requested", userId: u.id });
    } catch (e) { console.error("reset email failed", (e as Error).message); }
  }
  back("/forgot", "ok", RESET_SENT);
}

export async function resetPassword(fd: FormData) {
  const token = str(fd, "token"), password = String(fd.get("password") ?? ""), confirm = String(fd.get("confirm") ?? "");
  const here = `/reset/${token}`;
  const peek = await peekToken(token, "reset");
  if (!peek) back("/forgot", "err", "That reset link has expired or was already used. Ask for a new one.");
  if (password !== confirm) back(here, "err", "The two passwords don't match.");
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, peek!.t.userId)).limit(1);
  const weak = passwordProblem(password, u.email, u.name);
  if (weak) back(here, "err", weak);
  const userId = await consumeToken(token, "reset");
  if (userId !== u.id) back("/forgot", "err", "That reset link has expired or was already used. Ask for a new one.");
  // The link proves the person reads this inbox, so it also confirms the address.
  await db.update(schema.users).set({ passwordHash: await hashPassword(password), passwordChangedAt: new Date(), failedLogins: 0, lockedUntil: null, emailVerifiedAt: u.emailVerifiedAt ?? new Date() }).where(eq(schema.users.id, u.id));
  await revokeSessions(u.id);
  await db.delete(schema.authAttempts).where(eq(schema.authAttempts.key, "em:" + keyedHash(u.email)));
  await audit({ action: "auth.password_reset", userId: u.id });
  try { await sendMail({ to: u.email, subject: `Your ${APP_NAME} password was changed`, text: `Hello ${u.name},\n\nThe password for your ${APP_NAME} account was just reset, and every device was signed out.\n\nIf you didn't do this, reset it again straight away and tell whoever runs ${APP_NAME} for your business.\n\n${APP_NAME}` }); } catch { /* the reset itself succeeded */ }
  back("/login", "ok", u.totpEnabledAt ? "Password changed. Sign in with it and a code from your authenticator app." : "Password changed. Sign in with your new password.");
}

export async function sendVerification() {
  const ctx = await requireUser();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, ctx.user.id)).limit(1);
  if (u.emailVerifiedAt) back("/account", "ok", "Your email address is already confirmed.");
  if (!mailConfigured()) back("/account", "err", "Email sending isn't set up on this server.");
  const key = "vf:" + u.id;
  if ((await countRecent(key, 60)) >= 3) back("/account", "err", "We've sent a few links already. Check your inbox and spam folder, or try again in an hour.");
  await recordAttempt(key, true);
  try {
    await sendVerificationEmail(u.id, u.email, u.name);
  } catch (e) { back("/account", "err", `The email could not be sent: ${(e as Error).message.slice(0, 200)}`); }
  back("/account", "ok", `We've sent a link to ${u.email}. It works for three days.`);
}

async function sendVerificationEmail(userId: string, email: string, name: string) {
  const link = tokenUrl("verify", await issueToken(userId, "verify"));
  await sendMail({ to: email, subject: `Confirm your email for ${APP_NAME}`, text: `Hello ${name},\n\nPlease confirm this is your email address, so we can reach you about your account and you can reset your password if you forget it:\n\n${link}\n\nIf you didn't create a ${APP_NAME} account, ignore this email.\n\n${APP_NAME}` });
  await audit({ action: "auth.verify_sent", userId });
}

export async function confirmEmail(fd: FormData) {
  const userId = await consumeToken(str(fd, "token"), "verify");
  if (!userId) back("/login", "err", "That confirmation link has expired or was already used. Sign in and send a new one from Privacy and security.");
  await db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, userId));
  await audit({ action: "auth.email_verified", userId });
  const ctx = await getCtx();
  back(ctx ? "/dashboard" : "/login", "ok", "Email address confirmed. Thank you.");
}
