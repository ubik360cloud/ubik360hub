import { json, originOf, preflight } from "@/lib/mcp/http";
import { SCOPE } from "@/lib/mcp/oauth";

/** /.well-known/oauth-protected-resource (rewritten here by next.config.ts). */
export async function GET(request: Request) {
  const o = originOf(request);
  return json({
    resource: `${o}/api/mcp`,
    authorization_servers: [o],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Ubik360Hub Mail",
  });
}
export const OPTIONS = preflight;
