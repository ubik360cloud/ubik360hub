import { NextResponse } from "next/server";
import { writeWithAi } from "@/lib/ai";
import { mailboxByKey, senderFor, usesPenName } from "@/lib/config";
import { fail, guard } from "@/lib/http";
import { getMessage, getThread, freshText, type ThreadEntry } from "@/lib/mail";
import { parseId } from "@/lib/types";

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  try {
    const body = (await request.json()) as {
      instruction?: string;
      draft?: string;
      mailbox: string;
      replyTo?: string;
      forwardOf?: string;
      tone?: "friendly" | "formal" | "short";
    };
    const from = mailboxByKey(body.mailbox);
    if (!from) return fail(new Error("Pick the mailbox first."), 400);
    let thread: ThreadEntry[] | undefined;
    let subject: string | undefined;
    const reply = body.replyTo ? parseId(body.replyTo) : null;
    const fwd = !reply && body.forwardOf ? parseId(body.forwardOf) : null;
    if (reply) {
      // A reply reads the whole conversation, not just the last message.
      thread = await getThread(reply.mailbox, reply.folder, reply.uid);
      subject = (await getMessage(reply.mailbox, reply.folder, reply.uid)).detail.subject;
    } else if (fwd) {
      const { detail, body: b } = await getMessage(fwd.mailbox, fwd.folder, fwd.uid);
      const who = detail.from.name ? `${detail.from.name} <${detail.from.address}>` : detail.from.address;
      thread = [{ from: who, date: detail.date, mine: false, text: freshText(b) }];
      subject = detail.subject;
    }
    const text = await writeWithAi({
      instruction: String(body.instruction ?? "").slice(0, 2000),
      draft: body.draft,
      thread,
      subject,
      fromAddress: from.address,
      sender: senderFor(from),
      penName: usesPenName(from),
      tone: body.tone,
    });
    return NextResponse.json({ text, threadSize: thread?.length ?? 0 });
  } catch (e) {
    return fail(e);
  }
}
