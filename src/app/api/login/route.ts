import { NextResponse } from "next/server";
import { checkPassword, makeSessionValue, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";

export async function POST(request: Request) {
  const form = await request.formData();
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/mail");
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/mail";
  // Slow every attempt a little so guessing is pointless.
  await new Promise((r) => setTimeout(r, 400));
  if (!checkPassword(password)) {
    return NextResponse.redirect(new URL(`/login?error=1&next=${encodeURIComponent(safeNext)}`, request.url), 303);
  }
  const res = NextResponse.redirect(new URL(safeNext, request.url), 303);
  res.cookies.set(SESSION_COOKIE, makeSessionValue(), sessionCookieOptions);
  return res;
}
