import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { moveMessage } from "@/lib/mail";
import { parseId } from "@/lib/types";

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  const body = (await request.json()) as { id: string; to: string };
  const ref = parseId(body.id);
  if (!ref) return fail(new Error("Bad message id"), 400);
  if (!["archive", "trash", "inbox"].includes(body.to)) return fail(new Error("Bad target"), 400);
  try {
    await moveMessage(ref.mailbox, ref.folder, ref.uid, body.to as "archive" | "trash" | "inbox");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
