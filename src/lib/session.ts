// Signed session cookie and token checks. No Next.js imports, so the proxy can use it too.
import { createHmac, timingSafeEqual } from "node:crypto";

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
  const exp = Number(payload.split(".")[1]);
  return Number.isFinite(exp) && exp > Date.now();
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
