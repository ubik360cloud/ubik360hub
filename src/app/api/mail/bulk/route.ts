import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { actOnMany } from "@/lib/mail";
import { parseId } from "@/lib/types";

// One action on many messages at once (the list's select mode and swipes).
// Trash moves mail to the mailbox's Trash folder, so it can still be restored.
const ACTIONS = ["trash", "archive", "inbox", "read", "unread", "flag", "unflag"] as const;
type Action = (typeof ACTIONS)[number];

function change(action: Action) {
  if (action === "trash" || action === "archive" || action === "inbox") return { move: action };
  return {
    seen: action === "read" ? true : action === "unread" ? false : undefined,
    flagged: action === "flag" ? true : action === "unflag" ? false : undefined,
  };
}

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  const body = (await request.json().catch(() => ({}))) as { ids?: string[]; action?: string };
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String))] : [];
  if (!ids.length || ids.length > 200) return fail(new Error("Pick between 1 and 200 messages"), 400);
  if (!ACTIONS.includes(body.action as Action)) return fail(new Error("Bad action"), 400);
  const action = body.action as Action;

  // Group by mailbox and folder: the Mail API's bulk calls work on one folder at a time.
  const groups = new Map<string, { mailbox: string; folder: string; uids: string[]; ids: Map<string, string> }>();
  const failed: { id: string; error: string }[] = [];
  for (const id of ids) {
    const ref = parseId(id);
    if (!ref) {
      failed.push({ id, error: "Bad message id" });
      continue;
    }
    const k = `${ref.mailbox}\u0000${ref.folder}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { mailbox: ref.mailbox, folder: ref.folder, uids: [], ids: new Map() }));
    g.uids.push(ref.uid);
    g.ids.set(ref.uid, id);
  }

  await Promise.all(
    [...groups.values()].map(async (g) => {
      try {
        const bad = await actOnMany(g.mailbox, g.folder, g.uids, change(action));
        for (const b of bad) failed.push({ id: g.ids.get(b.uid) ?? b.uid, error: b.error });
      } catch (e) {
        for (const id of g.ids.values()) failed.push({ id, error: (e as Error).message });
      }
    }),
  );
  const failedIds = new Set(failed.map((f) => f.id));
  return NextResponse.json({ done: ids.filter((id) => !failedIds.has(id)), failed });
}
