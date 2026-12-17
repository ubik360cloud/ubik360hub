import { NextResponse } from "next/server";
import { guard } from "@/lib/http";
import { checkAuthRequest, connectorOff, issueCode } from "@/lib/mcp/oauth";

// The consent page posts here. Only the signed-in owner, from the hub's own page, gets a code.
export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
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
  const back = new URL(checked.req.redirectUri);
  if (connectorOff() || get("decision") !== "allow") {
    back.searchParams.set("error", "access_denied");
  } else {
    back.searchParams.set("code", issueCode(checked.req));
  }
  if (checked.req.state) back.searchParams.set("state", checked.req.state);
  return NextResponse.redirect(back, 303);
}
