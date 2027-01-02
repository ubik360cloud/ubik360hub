import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  checkLoginCode,
  checkPassword,
  makeSessionValue,
  PENDING_COOKIE,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/lib/auth";

export async function POST(request: Request) {
  const form = await request.formData();
  const code = form.get("code");
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/mail");
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/mail";
  // Slow every attempt a little so guessing is pointless.
  await new Promise((r) => setTimeout(r, 400));

  const jar = await cookies();
  const ok =
    code !== null
      ? checkLoginCode(jar.get(PENDING_COOKIE)?.value, String(code))
      : checkPassword(password);
  if (!ok) {
    const step = code !== null ? "step=code&" : "";
    return NextResponse.redirect(new URL(`/login?${step}error=1&next=${encodeURIComponent(safeNext)}`, request.url), 303);
  }
  const res = NextResponse.redirect(new URL(safeNext, request.url), 303);
  res.cookies.set(SESSION_COOKIE, makeSessionValue(), sessionCookieOptions);
  res.cookies.set(PENDING_COOKIE, "", { path: "/api/login", maxAge: 0 });
  return res;
}
