// Signed session cookie and token checks. No Next.js imports, so the proxy can use it too.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "hub_session";
const SESSION_DAYS = 60;

function secret(): string {
  const s = process.env.HUB_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("HUB_SESSION_SECRET is missing or too short.");
  return s;
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function makeSessionValue(): string {
  const exp = Date.now() + SESSION_DAYS * 86_400_000;
  const payload = `v1.${exp}`;
  return `${payload}.${sign(payload)}`;
}

export function verifySessionValue(value: string | undefined): boolean {
  if (!value) return false;
  const i = value.lastIndexOf(".");
  if (i < 0) return false;
  const payload = value.slice(0, i);
  const sig = value.slice(i + 1);
  let good: string;
  try {
    good = sign(payload);
  } catch {
    return false;
  }
  if (sig.length !== good.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return false;
  const [version, expText] = payload.split(".");
  if (version !== "v1") return false;
  const exp = Number(expText);
  return Number.isFinite(exp) && exp > Date.now();
}

// --- Sign-in codes ------------------------------------------------------------
// The hub emails an 8-character code to the owner's own mailbox. The browser that
// asked keeps a short-lived cookie with a random nonce; the code is an HMAC of that
// nonce, so nothing is stored on the server and only someone who can read the
// owner's mail can finish the sign-in. 40 bits and 10 minutes make guessing hopeless.
export const PENDING_COOKIE = "hub_login_pending";
const CODE_MINUTES = 10;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I

function codeFor(nonce: string, exp: number): string {
  const mac = createHmac("sha256", secret()).update(`code.${nonce}.${exp}`).digest();
  let out = "";
  for (let i = 0; i < 8; i++) out += ALPHABET[mac[i] % ALPHABET.length];
  return out;
}

export function makeLoginCode(): { code: string; pending: string; maxAge: number } {
  const nonce = randomBytes(16).toString("base64url");
  const exp = Date.now() + CODE_MINUTES * 60_000;
  return { code: codeFor(nonce, exp), pending: `${nonce}.${exp}`, maxAge: CODE_MINUTES * 60 };
}

export function checkLoginCode(pending: string | undefined, typed: string): boolean {
  if (!pending) return false;
  const [nonce, expText] = pending.split(".");
  const exp = Number(expText);
  if (!nonce || !Number.isFinite(exp) || exp < Date.now()) return false;
  const want = Buffer.from(codeFor(nonce, exp));
  const given = Buffer.from(typed.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  return want.length === given.length && timingSafeEqual(want, given);
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_DAYS * 86_400,
};

/** Constant-time check of a bearer token against one or more allowed values. */
export function bearerMatches(header: string | null, allowed: (string | undefined)[]): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7).trim());
  return allowed.some((a) => {
    if (!a) return false;
    const want = Buffer.from(a);
    return want.length === given.length && timingSafeEqual(want, given);
  });
}

/** Per-mailbox key put in the Hostinger webhook URL, so the hub can tell its own webhooks apart. */
export function hookKey(mailboxKey: string): string {
  return sign(`hook.v1.${mailboxKey}`).slice(0, 32);
}

export function hookKeyMatches(mailboxKey: string, given: string | null): boolean {
  if (!given) return false;
  const want = Buffer.from(hookKey(mailboxKey));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}
