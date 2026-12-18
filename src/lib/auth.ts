import "server-only";
import { scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySessionValue } from "./session";

export {
  SESSION_COOKIE,
  PENDING_COOKIE,
  makeSessionValue,
  makeLoginCode,
  checkLoginCode,
  sessionCookieOptions,
  bearerMatches,
} from "./session";

export const passwordEnabled = () => Boolean(process.env.HUB_PASSWORD_HASH);

// One person signs in: by a code emailed to their own mailbox, or by an optional
// password. The password is stored only as a
// scrypt hash (HUB_PASSWORD_HASH = "scrypt$<salt b64>$<hash b64>"), and the
// session is a signed cookie that lasts 60 days so the iPhone app stays open.

export function checkPassword(password: string): boolean {
  const stored = process.env.HUB_PASSWORD_HASH;
  if (!stored) return false;
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = scryptSync(password, Buffer.from(saltB64, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

export async function isSignedIn(): Promise<boolean> {
  const jar = await cookies();
  return verifySessionValue(jar.get(SESSION_COOKIE)?.value);
}

export async function requireSignedIn() {
  if (!(await isSignedIn())) throw new Error("Not signed in");
}
