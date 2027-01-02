import { json, preflight } from "@/lib/mcp/http";
import { connectorOff, exchangeCode, refresh } from "@/lib/mcp/oauth";

/** Token endpoint: authorization_code (with PKCE) and refresh_token. */
export async function POST(request: Request) {
  if (connectorOff()) return json({ error: "access_denied", error_description: "The Claude connector is turned off." }, 400);
  let p: URLSearchParams;
  const type = request.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const b = (await request.json()) as Record<string, unknown>;
      p = new URLSearchParams(Object.entries(b).map(([k, v]) => [k, String(v)]));
    } else {
      p = new URLSearchParams(await request.text());
    }
  } catch {
    return json({ error: "invalid_request", error_description: "Unreadable body." }, 400);
  }
  // A public client may still send its id by Basic auth.
  let clientId = p.get("client_id");
  const basic = request.headers.get("authorization");
  if (!clientId && basic?.startsWith("Basic ")) {
    clientId = decodeURIComponent(Buffer.from(basic.slice(6), "base64").toString("utf8").split(":")[0] ?? "");
  }
  const grant = p.get("grant_type");
  const result =
    grant === "authorization_code"
      ? exchangeCode({ code: p.get("code"), clientId, redirectUri: p.get("redirect_uri"), codeVerifier: p.get("code_verifier") })
      : grant === "refresh_token"
        ? refresh({ refreshToken: p.get("refresh_token"), clientId })
        : { error: "unsupported_grant_type", error_description: "Use authorization_code or refresh_token." };
  if ("error" in result) return json(result, result.error === "invalid_client" ? 401 : 400);
  return json(result, 200, { Pragma: "no-cache" });
}
export const OPTIONS = preflight;
