import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionValue } from "@/lib/session";

// Everything is behind the sign-in except the pieces that must load without it.
// /api/agent and /api/hooks check their own bearer tokens.
const OPEN = [/^\/login$/, /^\/api\/login$/, /^\/api\/agent\//, /^\/api\/hooks\//, /^\/manifest\.webmanifest$/, /^\/sw\.js$/];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (OPEN.some((r) => r.test(pathname))) return NextResponse.next();
  if (verifySessionValue(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // Skip Next.js internals and static files (icons, images).
  matcher: ["/((?!_next/|.*\\.(?:png|ico|svg|jpg|webp)$).*)"],
};
