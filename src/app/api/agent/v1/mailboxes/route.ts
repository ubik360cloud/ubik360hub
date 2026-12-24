import { NextResponse } from "next/server";
import { agentGuard } from "@/lib/agent";
import { mailboxStatuses } from "@/lib/mail";

/** GET /api/agent/v1/mailboxes: the tracked mailboxes, their business unit and unread count. */
export async function GET(request: Request) {
  const blocked = agentGuard(request);
  if (blocked) return blocked;
  const list = await mailboxStatuses();
  return NextResponse.json({
    mailboxes: list.map(({ key, address, label, unit, connected, unread }) => ({ key, address, label, unit, connected, unread })),
  });
}
