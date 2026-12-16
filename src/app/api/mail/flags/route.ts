import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { setFlags } from "@/lib/mail";
import { parseId } from "@/lib/types";

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  const body = (await request.json()) as { id: string; seen?: boolean; flagged?: boolean };
  const ref = parseId(body.id);
  if (!ref) return fail(new Error("Bad message id"), 400);
  try {
    await setFlags(ref.mailbox, ref.folder, ref.uid, {
      seen: typeof body.seen === "boolean" ? body.seen : undefined,
      flagged: typeof body.flagged === "boolean" ? body.flagged : undefined,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
