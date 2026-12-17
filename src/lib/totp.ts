import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Time-based one-time passwords (RFC 6238, HMAC-SHA1, 6 digits, 30-second steps): the codes shown by
 * Google Authenticator, Microsoft Authenticator, Authy, 1Password and similar apps.
 * Kept free of server-only imports so it can be unit-tested.
 */
export const TOTP = { digits: 6, period: 30, window: 1 } as const;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("Invalid base32 character.");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** A new 160-bit secret, base32-encoded (the size RFC 4226 recommends). */
export const newTotpSecret = () => base32Encode(randomBytes(20));

export const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / TOTP.period);

/** The code for one time step (RFC 4226 dynamic truncation). */
export function hotp(secret: Buffer, counter: number, digits: number = TOTP.digits): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const off = h[h.length - 1]! & 15;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 10 ** digits).padStart(digits, "0");
}

export const totpAt = (secretB32: string, ms = Date.now()) => hotp(base32Decode(secretB32), stepAt(ms));

/**
 * Checks a code against the current step and one step either side (clock drift).
 * Returns the matched step so the caller can store it and refuse the same code twice (replay), or null.
 * `lastStep` is the step of the last code accepted for this person.
 */
export function verifyTotp(secretB32: string, code: string, lastStep = 0, ms = Date.now()): number | null {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const key = base32Decode(secretB32);
  const now = stepAt(ms);
  for (let s = now - TOTP.window; s <= now + TOTP.window; s++) {
    if (s <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(c))) return s;
  }
  return null;
}

/** The link an authenticator app reads from the QR code (Key URI format). */
export function otpauthUri(secretB32: string, account: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const q = new URLSearchParams({ secret: secretB32, issuer, algorithm: "SHA1", digits: String(TOTP.digits), period: String(TOTP.period) });
  return `otpauth://totp/${label}?${q}`;
}

/* ---------- recovery codes ---------- */

export const RECOVERY_COUNT = 10;

/** Ten single-use codes like "K7QM2-XR4PD" (50 random bits each). Show once; store only hashes. */
export function newRecoveryCodes(n = RECOVERY_COUNT): string[] {
  return Array.from({ length: n }, () => {
    const s = base32Encode(randomBytes(7)).slice(0, 10);
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

/** Normalises what someone types (case, spaces, dashes, and 0/1/8 for O/I/B) before hashing. */
export function normaliseRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "").replace(/0/g, "O").replace(/1/g, "I").replace(/8/g, "B");
}

export const hashRecoveryCode = (input: string) => createHash("sha256").update("ft-recovery:" + normaliseRecoveryCode(input)).digest("hex");

export const looksLikeRecoveryCode = (input: string) => /^[A-Z2-7]{10}$/.test(normaliseRecoveryCode(input));
