import { json, originOf, preflight } from "@/lib/mcp/http";
import { SCOPE } from "@/lib/mcp/oauth";

/** /.well-known/oauth-authorization-server (rewritten here by next.config.ts). */
export async function GET(request: Request) {
  const o = originOf(request);
  return json({
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/api/oauth/token`,
    registration_endpoint: `${o}/api/oauth/register`,
    scopes_supported: [SCOPE],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
  });
}
export const OPTIONS = preflight;
