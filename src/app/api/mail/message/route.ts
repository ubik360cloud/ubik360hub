import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { getAttachment, getMessage, setFlags } from "@/lib/mail";
import { parseId } from "@/lib/types";

const INLINE_LIMIT = 3 * 1024 * 1024;

export async function GET(request: Request) {
  const blocked = await guard(request);
  if (blocked) return blocked;
  const ref = parseId(new URL(request.url).searchParams.get("id") ?? "");
  if (!ref) return fail(new Error("Bad message id"), 400);
  try {
    const { detail, body } = await getMessage(ref.mailbox, ref.folder, ref.uid);
    // Embedded pictures (cid:) are turned into data URLs here, because the
    // sandboxed frame that shows the mail can't load anything from the hub.
    let html = body.html;
    if (html && html.includes("cid:")) {
      let budget = INLINE_LIMIT;
      for (const a of detail.attachments) {
        if (!a.contentId || a.size > budget) continue;
        const cid = a.contentId.replace(/^<|>$/g, "");
        if (!html.includes(`cid:${cid}`)) continue;
        const res = await getAttachment(ref.mailbox, ref.folder, ref.uid, a.id);
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        budget -= buf.length;
        html = html.split(`cid:${cid}`).join(`data:${a.contentType};base64,${buf.toString("base64")}`);
      }
    }
    // Opening a message marks it read, like any mail app.
    if (detail.unread) {
      await setFlags(ref.mailbox, ref.folder, ref.uid, { seen: true }).catch(() => {});
      detail.unread = false;
    }
    return NextResponse.json({ detail, body: { text: body.text, html } });
  } catch (e) {
    return fail(e);
  }
}
