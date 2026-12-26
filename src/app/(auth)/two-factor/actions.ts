"use server";
import { requireUser, revokeSessions } from "@/lib/auth";
import { checkSecondFactor, confirmSetup, replaceRecoveryCodes } from "@/lib/mfa";
import { audit } from "@/lib/security";

export type CodesState = { error?: string; codes?: string[] } | null;

/** Turns two-factor sign-in on once the person enters a code from their app. Returns recovery codes to show once. */
export async function enableTwoFactor(_prev: CodesState, fd: FormData): Promise<CodesState> {
  const ctx = await requireUser();
  if (ctx.user.mfa) return { error: "Two-factor sign-in is already on." };
  const codes = await confirmSetup(ctx.user.id, String(fd.get("code") ?? ""));
  if (!codes) return { error: "That code is not right. Check the time on your phone is set automatically and try the newest code." };
  // Other devices signed in with the password alone; sign them out.
  await revokeSessions(ctx.user.id, ctx.sessionId);
  await audit({ action: "auth.mfa_enabled", userId: ctx.user.id });
  return { codes };
}

/** New recovery codes; the old ones stop working. Needs a current code. */
export async function regenerateRecoveryCodes(_prev: CodesState, fd: FormData): Promise<CodesState> {
  const ctx = await requireUser();
  if (!ctx.user.mfa) return { error: "Turn on two-factor sign-in first." };
  const r = await checkSecondFactor(ctx.user.id, String(fd.get("code") ?? ""));
  if (!r.ok) return { error: r.reason === "limit" ? "Too many wrong codes. Wait 15 minutes and try again." : "That code is not right." };
  const codes = await replaceRecoveryCodes(ctx.user.id);
  await audit({ action: "auth.recovery_regenerated", userId: ctx.user.id });
  return { codes };
}
