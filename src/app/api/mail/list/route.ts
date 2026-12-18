import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { listMessages } from "@/lib/mail";
import type { FolderRole } from "@/lib/types";

const ROLES: FolderRole[] = ["inbox", "sent", "drafts", "archive", "trash", "junk"];

export async function GET(request: Request) {
  const blocked = await guard(request);
  if (blocked) return blocked;
  const p = new URL(request.url).searchParams;
  const folder = (ROLES as string[]).includes(p.get("folder") ?? "") ? (p.get("folder") as FolderRole) : "inbox";
  try {
    const result = await listMessages({
      mailboxes: p.get("mailboxes")?.split(",").filter(Boolean),
      folder,
      page: Number(p.get("page") ?? "1") || 1,
      perPage: 40,
      unreadOnly: p.get("unread") === "1",
      flaggedOnly: p.get("flagged") === "1",
      search: p.get("q")?.trim() || undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    return fail(e);
  }
}
