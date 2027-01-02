import { NextResponse } from "next/server";
import { json, originOf, preflight } from "@/lib/mcp/http";
import { checkAccess } from "@/lib/mcp/oauth";
import { handle } from "@/lib/mcp/rpc";
import { TOOLS, callTool } from "@/lib/mcp/tools";

// The Claude connector: an MCP server (Streamable HTTP, stateless JSON) behind OAuth.
// Add https://hub.ubik360.com/api/mcp as a custom connector in Claude's settings.

export const maxDuration = 60;

function unauthorized(request: Request) {
  const meta = `${originOf(request)}/.well-known/oauth-protected-resource`;
  return json({ error: "Sign in to Ubik360Hub first." }, 401, {
    "WWW-Authenticate": `Bearer resource_metadata="${meta}"`,
  });
}

export async function POST(request: Request) {
  if (!checkAccess(request.headers.get("authorization"))) return unauthorized(request);
  let msg: unknown;
  try {
    msg = await request.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  const answer = await handle(msg, { tools: TOOLS, call: callTool });
  if (!answer) return new NextResponse(null, { status: 202 });
  return json(answer);
}

// No event stream and no sessions here.
export async function GET(request: Request) {
  if (!checkAccess(request.headers.get("authorization"))) return unauthorized(request);
  return json({ error: "Use POST." }, 405, { Allow: "POST" });
}
export async function DELETE() {
  return json({ error: "No sessions to end." }, 405, { Allow: "POST" });
}
export const OPTIONS = preflight;
