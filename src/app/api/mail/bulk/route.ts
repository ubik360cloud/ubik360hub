import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { moveMessage, setFlags } from "@/lib/mail";
import { parseId } from "@/lib/types";

// One action on many messages at once (the list's select mode and swipes).
// Trash moves mail to the mailbox's Trash folder, so it can still be restored.
const ACTIONS = ["trash", "archive", "inbox", "read", "unread", "flag", "unflag"] as const;
type Action = (typeof ACTIONS)[number];

async function one(id: string, action: Action) {
  const ref = parseId(id);
  if (!ref) throw new Error("Bad message id");
  if (action === "trash" || action === "archive" || action === "inbox") {
    return moveMessage(ref.mailbox, ref.folder, ref.uid, action);
  }
  return setFlags(ref.mailbox, ref.folder, ref.uid, {
    seen: action === "read" ? true : action === "unread" ? false : undefined,
    flagged: action === "flag" ? true : action === "unflag" ? false : undefined,
  });
}

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  const body = (await request.json().catch(() => ({}))) as { ids?: string[]; action?: string };
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String))] : [];
  if (!ids.length || ids.length > 200) return fail(new Error("Pick between 1 and 200 messages"), 400);
  if (!ACTIONS.includes(body.action as Action)) return fail(new Error("Bad action"), 400);
  const action = body.action as Action;

  const done: string[] = [];
  const failed: { id: string; error: string }[] = [];
  let next = 0;
  // A few at a time, so the Mail API's rate limit isn't hit.
  await Promise.all(
    Array.from({ length: Math.min(4, ids.length) }, async () => {
      while (next < ids.length) {
        const id = ids[next++];
        try {
          await one(id, action);
          done.push(id);
        } catch (e) {
          failed.push({ id, error: (e as Error).message });
        }
      }
    }),
  );
  return NextResponse.json({ done, failed });
}
