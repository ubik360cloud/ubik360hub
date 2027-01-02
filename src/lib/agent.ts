import "server-only";
import { NextResponse } from "next/server";
import { bearerMatches } from "./session";

// Agent routes require this bearer, including the explicit cleanup operation.

export function agentGuard(request: Request): NextResponse | null {
  if (!process.env.HUB_AGENT_TOKEN) {
    return NextResponse.json({ error: "Agent API is off (HUB_AGENT_TOKEN not set)" }, { status: 503 });
  }
  if (!bearerMatches(request.headers.get("authorization"), [process.env.HUB_AGENT_TOKEN])) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
