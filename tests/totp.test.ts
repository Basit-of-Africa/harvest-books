import { test } from "node:test";
import assert from "node:assert/strict";
import {
  base32Decode, base32Encode, hashRecoveryCode, hotp, looksLikeRecoveryCode, newRecoveryCodes, newTotpSecret, otpauthUri, totpAt, verifyTotp,
} from "../src/lib/totp";

// RFC 6238 appendix B test secret (ASCII "12345678901234567890").
const RFC = base32Encode(Buffer.from("12345678901234567890"));

test("base32 round-trips and matches the RFC 4648 vector", () => {
  assert.equal(base32Encode(Buffer.from("foobar")), "MZXW6YTBOI");
  assert.equal(base32Decode("MZXW6YTBOI").toString(), "foobar");
  assert.equal(base32Decode("mzxw 6ytb-oi").toString(), "foobar");
  assert.throws(() => base32Decode("MZ1"));
});

test("HOTP matches the RFC 4226 test values", () => {
  const key = Buffer.from("12345678901234567890");
  assert.deepEqual([0, 1, 2, 9].map((c) => hotp(key, c)), ["755224", "287082", "359152", "520489"]);
});

test("TOTP matches the RFC 6238 SHA-1 test values (last 6 digits)", () => {
  assert.equal(totpAt(RFC, 59_000), "287082");
  assert.equal(totpAt(RFC, 1111111109_000), "081804");
  assert.equal(totpAt(RFC, 1234567890_000), "005924");
  assert.equal(totpAt(RFC, 2000000000_000), "279037");
});

test("verify accepts one step of drift, rejects older codes and replays", () => {
  const now = 1234567890_000;
  const code = totpAt(RFC, now);
  const step = verifyTotp(RFC, code, 0, now);
  assert.equal(step, Math.floor(now / 30000));
  assert.equal(verifyTotp(RFC, code, 0, now + 30_000), step, "previous step still accepted");
  assert.equal(verifyTotp(RFC, code, 0, now + 90_000), null, "too old");
  assert.equal(verifyTotp(RFC, code, step!, now), null, "same code twice");
  assert.equal(verifyTotp(RFC, "12345", 0, now), null);
  assert.equal(verifyTotp(RFC, "abcdef", 0, now), null);
  assert.equal(verifyTotp(RFC, code.slice(0, 3) + " " + code.slice(3), 0, now), step, "spaces ignored");
});

test("new secrets are 160 bits", () => {
  const s = newTotpSecret();
  assert.equal(base32Decode(s).length, 20);
  assert.notEqual(s, newTotpSecret());
});

test("otpauth link carries issuer, account and secret", () => {
  const u = new URL(otpauthUri("ABCDEF", "ada@farm.ng", "FarmTrace"));
  assert.equal(u.protocol, "otpauth:");
  assert.equal(u.host, "totp");
  assert.equal(decodeURIComponent(u.pathname), "/FarmTrace:ada@farm.ng");
  assert.equal(u.searchParams.get("secret"), "ABCDEF");
  assert.equal(u.searchParams.get("issuer"), "FarmTrace");
});

test("recovery codes are unique, well-formed and forgiving to type", () => {
  const codes = newRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
  const c = codes[0]!;
  assert.equal(hashRecoveryCode(c.toLowerCase().replace("-", " ")), hashRecoveryCode(c));
  assert.ok(looksLikeRecoveryCode(c.replace("-", "")));
  assert.ok(!looksLikeRecoveryCode("123456"));
  assert.equal(hashRecoveryCode("ABCDE-FGHIO"), hashRecoveryCode("abcde fghi0"), "zero read as O");
});
