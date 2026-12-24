import "server-only";
import { NextResponse } from "next/server";
import { bearerMatches } from "./session";

// The read API Claude (Claude Duet) will use later. Read-only by design:
// nothing under /api/agent can send, move, flag or delete mail.

export function agentGuard(request: Request): NextResponse | null {
  if (!process.env.HUB_AGENT_TOKEN) {
    return NextResponse.json({ error: "Agent API is off (HUB_AGENT_TOKEN not set)" }, { status: 503 });
  }
  if (!bearerMatches(request.headers.get("authorization"), [process.env.HUB_AGENT_TOKEN])) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
