import { NextResponse } from "next/server";
import { agentGuard } from "@/lib/agent";
import { listMessages } from "@/lib/mail";
import { mailboxByKey, isConfigured } from "@/lib/config";
import type { FolderRole } from "@/lib/types";

/**
 * GET /api/agent/v1/messages
 *   ?mailbox=hello-360,jose-ubik   (keys; default all)
 *   &folder=inbox|sent|archive|trash|junk     (default inbox)
 *   &since=2026-12-01              (received on or after)
 *   &unread=1  &flagged=1  &q=words  &page=1
 * Newest first. Summaries only; fetch one message for its text.
 */
export async function GET(request: Request) {
  const blocked = agentGuard(request);
  if (blocked) return blocked;
  const p = new URL(request.url).searchParams;
  const folder = p.get("folder") ?? "inbox";
  const mailboxes = p.get("mailbox")?.split(",");
  const page = Number(p.get("page") ?? 1);
  if (!["inbox", "sent", "archive", "trash", "junk"].includes(folder) ||
      ["folder", "mailbox"].some(k => p.getAll(k).length > 1) ||
      mailboxes?.some(k => {
        const box = mailboxByKey(k);
        return !box || !isConfigured(box);
      }) || !Number.isSafeInteger(page) || page < 1 || page > 20) {
    return NextResponse.json({ error: "Invalid folder, mailbox or page" }, { status: 400 });
  }
  const since = /^\d{4}-\d{2}-\d{2}$/.test(p.get("since") ?? "") ? (p.get("since") as string) : undefined;
  const result = await listMessages({
    mailboxes,
    agentList: true,
    folder: folder as FolderRole,
    since,
    page,
    perPage: 50,
    unreadOnly: p.get("unread") === "1",
    flaggedOnly: p.get("flagged") === "1",
    search: p.get("q")?.trim() || undefined,
  });
  return NextResponse.json({ ...result, folder, truncated: page === 20 && result.hasMore, hasMore: page < 20 && result.hasMore });
}
