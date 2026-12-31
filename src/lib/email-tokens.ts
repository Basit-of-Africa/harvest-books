import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { sha256 } from "./auth";
import { appUrl } from "./payments/service";

export type TokenPurpose = "reset" | "verify";
/** Reset links are short-lived; verification links can wait a few days in an inbox. */
export const TOKEN_MINUTES: Record<TokenPurpose, number> = { reset: 30, verify: 3 * 24 * 60 };

/** Make a new link token. Any earlier unused token for the same purpose stops working. */
export async function issueToken(userId: string, purpose: TokenPurpose): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.transaction(async (tx) => {
    await tx.update(schema.userTokens).set({ usedAt: new Date() }).where(and(eq(schema.userTokens.userId, userId), eq(schema.userTokens.purpose, purpose), isNull(schema.userTokens.usedAt)));
    await tx.insert(schema.userTokens).values({ userId, purpose, tokenHash: sha256(token), expiresAt: new Date(Date.now() + TOKEN_MINUTES[purpose] * 60_000) });
  });
  return token;
}

const valid = (token: string) => typeof token === "string" && /^[A-Za-z0-9_-]{30,60}$/.test(token);

/** Look a token up without using it (to show the form). */
export async function peekToken(token: string, purpose: TokenPurpose) {
  if (!valid(token)) return null;
  const [row] = await db.select({ t: schema.userTokens, email: schema.users.email }).from(schema.userTokens).innerJoin(schema.users, eq(schema.users.id, schema.userTokens.userId))
    .where(and(eq(schema.userTokens.tokenHash, sha256(token)), eq(schema.userTokens.purpose, purpose), isNull(schema.userTokens.usedAt), gt(schema.userTokens.expiresAt, new Date()))).limit(1);
  return row ?? null;
}

/** Use a token: marks it spent in the same statement that checks it, so it can only be used once. */
export async function consumeToken(token: string, purpose: TokenPurpose): Promise<string | null> {
  if (!valid(token)) return null;
  const [row] = await db.update(schema.userTokens).set({ usedAt: new Date() })
    .where(and(eq(schema.userTokens.tokenHash, sha256(token)), eq(schema.userTokens.purpose, purpose), isNull(schema.userTokens.usedAt), gt(schema.userTokens.expiresAt, new Date())))
    .returning({ userId: schema.userTokens.userId });
  return row?.userId ?? null;
}

export const tokenUrl = (purpose: TokenPurpose, token: string) => `${appUrl()}/${purpose === "reset" ? "reset" : "verify"}/${token}`;
