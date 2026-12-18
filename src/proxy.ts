import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionValue } from "@/lib/session";

// Everything is behind the sign-in except the pieces that must load without it.
// /api/agent, /api/hooks and /api/mcp check their own bearer tokens.
const OPEN = [
  /^\/login$/,
  /^\/api\/login(\/code)?$/,
  /^\/robots\.txt$/,
  /^\/api\/agent\//,
  /^\/api\/hooks\//,
  /^\/manifest\.webmanifest$/,
  /^\/sw\.js$/,
  // Claude connector: discovery, registration and tokens are public by design (OAuth);
  // /api/mcp checks its own access token. /oauth/authorize stays behind the sign-in.
  /^\/\.well-known\/oauth-(authorization-server|protected-resource)(\/.*)?$/,
  /^\/api\/oauth\/(metadata|resource|register|token)$/,
  /^\/api\/mcp$/,
];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (OPEN.some((r) => r.test(pathname))) return withNoIndex(NextResponse.next());
  if (verifySessionValue(request.cookies.get(SESSION_COOKIE)?.value)) return withNoIndex(NextResponse.next());
  if (pathname.startsWith("/api/")) {
    return withNoIndex(NextResponse.json({ error: "Not signed in" }, { status: 401 }));
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
  return withNoIndex(NextResponse.redirect(url));
}

// Belt and braces: next.config.ts sets this header too, but redirects and 401s
// made here should carry it as well.
function withNoIndex(res: NextResponse) {
  res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet, noimageindex");
  return res;
}

export const config = {
  // Skip Next.js internals and static files (icons, images).
  matcher: ["/((?!_next/|.*\\.(?:png|ico|svg|jpg|webp)$).*)"],
};
