import { NextResponse } from "next/server";
import { writeWithAi } from "@/lib/ai";
import { mailboxByKey } from "@/lib/config";
import { fail, guard } from "@/lib/http";
import { getMessage } from "@/lib/mail";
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
      tone?: "friendly" | "formal" | "short";
    };
    const from = mailboxByKey(body.mailbox);
    if (!from) return fail(new Error("Pick the mailbox first."), 400);
    let replyingTo: { from: string; subject: string; text: string } | undefined;
    const ref = body.replyTo ? parseId(body.replyTo) : null;
    if (ref) {
      const { detail, body: b } = await getMessage(ref.mailbox, ref.folder, ref.uid);
      const text = b.text ?? (b.html ?? "").replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replace(/\s+/g, " ");
      replyingTo = {
        from: detail.from.name ? `${detail.from.name} <${detail.from.address}>` : detail.from.address,
        subject: detail.subject,
        text,
      };
    }
    const text = await writeWithAi({
      instruction: String(body.instruction ?? "").slice(0, 2000),
      draft: body.draft,
      replyingTo,
      fromAddress: from.address,
      tone: body.tone,
    });
    return NextResponse.json({ text });
  } catch (e) {
    return fail(e);
  }
}
