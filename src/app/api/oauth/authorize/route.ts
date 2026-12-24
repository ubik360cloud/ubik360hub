import { NextResponse } from "next/server";
import { guard } from "@/lib/http";
import { checkAuthRequest, checkConsent, connectorOff, issueCode } from "@/lib/mcp/oauth";

// The consent page posts here. Only the signed-in owner, from the hub's own page, gets a code.
// A plain form post from a page served with Referrer-Policy: no-referrer arrives with
// "Origin: null" (iPhone Safari does this), so the page's signed consent token is what proves
// the post came from the hub. A real, different origin is still turned away.
export async function POST(request: Request) {
  const blocked = await guard(request);
  if (blocked) return blocked;
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (origin && origin !== "null") {
    let same = false;
    try {
      same = new URL(origin).host === host;
    } catch {}
    if (!same) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  }
  const form = await request.formData();
  const get = (k: string) => (form.get(k) === null ? undefined : String(form.get(k)));
  const checked = checkAuthRequest({
    clientId: get("client_id"),
    redirectUri: get("redirect_uri"),
    responseType: get("response_type"),
    state: get("state"),
    codeChallenge: get("code_challenge"),
    codeChallengeMethod: get("code_challenge_method"),
    resource: get("resource"),
  });
  if (!checked.ok) {
    return NextResponse.json({ error: checked.error }, { status: 400 });
  }
  if (!checkConsent(get("consent"), checked.req)) {
    return NextResponse.json({ error: "This page has expired. Go back to Claude and connect again." }, { status: 403 });
  }
  const back = new URL(checked.req.redirectUri);
  if (connectorOff() || get("decision") !== "allow") {
    back.searchParams.set("error", "access_denied");
  } else {
    back.searchParams.set("code", issueCode(checked.req));
  }
  if (checked.req.state) back.searchParams.set("state", checked.req.state);
  return NextResponse.redirect(back, 303);
}
