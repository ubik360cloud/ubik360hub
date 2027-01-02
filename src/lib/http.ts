import "server-only";
import { NextResponse } from "next/server";
import { isSignedIn } from "./auth";

// Shared checks for the app's own API routes. The proxy already turns away
// signed-out calls; this repeats the check and blocks cross-site posts.

export async function guard(request: Request, opts: { write?: boolean } = {}): Promise<NextResponse | null> {
  if (!(await isSignedIn())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (opts.write) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    let same = false;
    try {
      // A form post from a no-referrer page sends "Origin: null", which isn't a URL.
      same = !!origin && !!host && new URL(origin).host === host;
    } catch {}
    if (!same) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  }
  return null;
}

export function fail(e: unknown, status = 500) {
  const message = e instanceof Error ? e.message : "Something went wrong";
  return NextResponse.json({ error: message }, { status });
}
