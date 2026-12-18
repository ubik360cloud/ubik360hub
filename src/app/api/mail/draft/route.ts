import { NextResponse } from "next/server";
import { mailboxByKey } from "@/lib/config";
import { fail, guard } from "@/lib/http";
import { saveDraft } from "@/lib/mail";
import type { Address, OutgoingAttachment } from "@/lib/types";

// Saves a new email, unsent, in a mailbox's Drafts folder. Used by /drafts/receive, which
// takes drafts handed over by the 360 Print Studio admin ("Save draft with PDF").
// Signed-in, same-origin only, like the send route. It never sends anything.

const MAX_TOTAL = 4 * 1024 * 1024; // Vercel caps a request at 4.5 MB.
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

function list(v: unknown): Address[] {
  return (Array.isArray(v) ? v : [])
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .map((address) => ({ address }));
}

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const mailbox = String(body.mailbox ?? "");
    const m = mailboxByKey(mailbox);
    if (!m) return fail(new Error("Pick the mailbox to save the draft in."), 400);
    if (m.source.kind === "ouner") return fail(new Error(`${m.address} can't keep drafts in the hub.`), 400);
    const to = list(body.to);
    const cc = list(body.cc);
    const bad = [...to, ...cc].find((a) => !EMAIL.test(a.address));
    if (bad) return fail(new Error(`"${bad.address}" isn't an email address.`), 400);
    if (to.length === 0) return fail(new Error("Add at least one recipient."), 400);
    const subject = String(body.subject ?? "").slice(0, 500);
    const text = String(body.text ?? "");
    const html = typeof body.html === "string" && body.html ? body.html : undefined;
    if (!text.trim() && !html) return fail(new Error("The message is empty."), 400);

    const attachments: OutgoingAttachment[] = [];
    let total = 0;
    for (const a of Array.isArray(body.attachments) ? body.attachments : []) {
      const x = a as Record<string, unknown>;
      const content = String(x?.content ?? "");
      if (!content) continue;
      total += Math.floor((content.length * 3) / 4);
      if (total > MAX_TOTAL) return fail(new Error("Files over 4 MB in total can't be saved from here yet."), 413);
      attachments.push({
        filename: String(x.filename ?? "attachment").slice(0, 200),
        contentType: String(x.contentType ?? "application/octet-stream"),
        content,
      });
    }

    const saved = await saveDraft({ mailbox, to, cc, bcc: [], subject, text, html, attachments });
    return NextResponse.json({ ok: true, mailbox: m.address, folder: saved.folder, uid: saved.uid });
  } catch (e) {
    return fail(e);
  }
}
