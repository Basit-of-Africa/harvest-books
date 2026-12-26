import "server-only";
import { cookies } from "next/headers";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { newToken, sha256 } from "@/lib/auth";
import { seal, unseal } from "@/lib/crypto";
import { countRecent, recordAttempt } from "@/lib/security";
import { hashRecoveryCode, looksLikeRecoveryCode, newRecoveryCodes, verifyTotp } from "@/lib/totp";

/**
 * Second sign-in step. After the password is right, a short-lived challenge is stored and its token set
 * in an httpOnly cookie scoped to /login. The session is only created once the code is right.
 */
const PROD = process.env.NODE_ENV === "production";
export const MFA_COOKIE = PROD ? "__Secure-ft_mfa" : "ft_mfa";
const CHALLENGE_MINUTES = 10;
/** Wrong codes allowed per challenge, and per person across challenges in 15 minutes. */
export const MFA_LIMITS = { perChallenge: 5, perUser: 10, windowMinutes: 15 };

export async function startChallenge(userId: string) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + CHALLENGE_MINUTES * 60_000);
  await db.delete(schema.loginChallenges).where(eq(schema.loginChallenges.userId, userId));
  await db.insert(schema.loginChallenges).values({ id: sha256(token), userId, expiresAt });
  (await cookies()).set(MFA_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: PROD, path: "/login", expires: expiresAt });
}

/** The pending challenge for this browser, with the person it belongs to. */
export async function currentChallenge() {
  const token = (await cookies()).get(MFA_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const [row] = await db.select({ c: schema.loginChallenges, u: schema.users })
    .from(schema.loginChallenges).innerJoin(schema.users, eq(schema.users.id, schema.loginChallenges.userId))
    .where(and(eq(schema.loginChallenges.id, sha256(token)), gt(schema.loginChallenges.expiresAt, new Date()))).limit(1);
  return row ?? null;
}

export async function endChallenge(id?: string) {
  const jar = await cookies();
  const token = jar.get(MFA_COOKIE)?.value;
  const key = id ?? (token ? sha256(token) : null);
  if (key) await db.delete(schema.loginChallenges).where(eq(schema.loginChallenges.id, key));
  jar.set(MFA_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: PROD, path: "/login", maxAge: 0 });
}

export type SecondFactor = { ok: true; method: "totp" | "recovery"; left: number } | { ok: false; reason: "limit" | "wrong" };

/**
 * Checks an authenticator code or a recovery code for one person, with brute-force limits.
 * On success the code is spent: the time step is recorded, or the recovery code removed.
 */
export async function checkSecondFactor(userId: string, input: string): Promise<SecondFactor> {
  const key = "mfa:" + userId;
  if ((await countRecent(key, MFA_LIMITS.windowMinutes, true)) >= MFA_LIMITS.perUser) return { ok: false, reason: "limit" };
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!u?.totpEnabledAt || !u.totpSecret) return { ok: false, reason: "wrong" };
  const code = input.trim().slice(0, 40);

  if (/^[\d\s]{6,8}$/.test(code)) {
    const step = verifyTotp(unseal(u.totpSecret), code, u.totpLastStep);
    // Conditional update: two requests racing with the same code can't both succeed.
    if (step !== null) {
      const done = await db.update(schema.users).set({ totpLastStep: step })
        .where(and(eq(schema.users.id, userId), lt(schema.users.totpLastStep, step))).returning({ id: schema.users.id });
      if (done.length) return { ok: true, method: "totp", left: u.recoveryCodes.length };
    }
  } else if (looksLikeRecoveryCode(code)) {
    const h = hashRecoveryCode(code);
    if (u.recoveryCodes.includes(h)) {
      const done = await db.update(schema.users)
        .set({ recoveryCodes: sql`${schema.users.recoveryCodes} - ${h}::text` })
        .where(and(eq(schema.users.id, userId), sql`${schema.users.recoveryCodes} ? ${h}::text`)).returning({ codes: schema.users.recoveryCodes });
      if (done.length) return { ok: true, method: "recovery", left: done[0]!.codes.length };
    }
  }
  await recordAttempt(key, false);
  return { ok: false, reason: "wrong" };
}

/** Starts setup: a new secret, sealed, held until the person proves their app has it. */
export async function beginSetup(userId: string, secretB32: string) {
  await db.update(schema.users).set({ totpPending: seal(secretB32) }).where(eq(schema.users.id, userId));
}

export const pendingSecret = (sealed: string) => (sealed ? unseal(sealed) : null);

/** Confirms setup with a code from the app. Returns the recovery codes to show once, or null if the code is wrong. */
export async function confirmSetup(userId: string, code: string): Promise<string[] | null> {
  const key = "mfa:" + userId;
  if ((await countRecent(key, MFA_LIMITS.windowMinutes, true)) >= MFA_LIMITS.perUser) return null;
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const secret = u ? pendingSecret(u.totpPending) : null;
  const step = secret ? verifyTotp(secret, code, 0) : null;
  if (!secret || step === null) { await recordAttempt(key, false); return null; }
  const codes = newRecoveryCodes();
  await db.update(schema.users).set({
    totpSecret: seal(secret), totpPending: "", totpEnabledAt: new Date(), totpLastStep: step, recoveryCodes: codes.map(hashRecoveryCode),
  }).where(eq(schema.users.id, userId));
  return codes;
}

export async function replaceRecoveryCodes(userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await db.update(schema.users).set({ recoveryCodes: codes.map(hashRecoveryCode) }).where(eq(schema.users.id, userId));
  return codes;
}

export async function disableTwoFactor(userId: string) {
  await db.update(schema.users).set({ totpSecret: "", totpPending: "", totpEnabledAt: null, totpLastStep: 0, recoveryCodes: [] }).where(eq(schema.users.id, userId));
}

/** Businesses this person belongs to that insist on two-factor sign-in. */
export async function businessesRequiring2fa(userId: string) {
  return db.select({ id: schema.businesses.id, name: schema.businesses.name }).from(schema.memberships)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.memberships.businessId))
    .where(and(eq(schema.memberships.userId, userId), eq(schema.businesses.require2fa, true)));
}
