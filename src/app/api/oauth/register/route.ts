import { json, preflight } from "@/lib/mcp/http";
import { connectorOff, registerClient } from "@/lib/mcp/oauth";

/** Dynamic client registration (RFC 7591). Only Claude's callback addresses are accepted. */
export async function POST(request: Request) {
  if (connectorOff()) return json({ error: "access_denied", error_description: "The Claude connector is turned off." }, 403);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "invalid_client_metadata", error_description: "Send JSON." }, 400);
  }
  const r = registerClient(body);
  if (!r.ok) return json({ error: r.error, error_description: r.description }, 400);
  return json(
    {
      client_id: r.clientId,
      client_id_issued_at: r.client.iat,
      client_name: r.client.name,
      redirect_uris: r.client.redirects,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
  );
}
export const OPTIONS = preflight;
