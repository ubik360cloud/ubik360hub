import { NextResponse } from "next/server";
import { mailboxByKey } from "@/lib/config";
import { fail, guard } from "@/lib/http";
import { cleanHtml } from "@/lib/html";
import { discardDraft, draftAttachments, sendMessage } from "@/lib/mail";
import type { Address, OutgoingAttachment } from "@/lib/types";
import { parseId } from "@/lib/types";

const MAX_TOTAL = 4 * 1024 * 1024; // Vercel caps a request at 4.5 MB.
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

function parseList(v: FormDataEntryValue | null): Address[] {
  return String(v ?? "")
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/^(.*)<([^>]+)>$/);
      return m ? { name: m[1].trim().replace(/^"|"$/g, "") || undefined, address: m[2].trim() } : { address: s };
    });
}

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  try {
    const form = await request.formData();
    const mailbox = String(form.get("mailbox") ?? "");
    if (!mailboxByKey(mailbox)) return fail(new Error("Pick the mailbox to send from."), 400);
    const to = parseList(form.get("to"));
    const cc = parseList(form.get("cc"));
    const bcc = parseList(form.get("bcc"));
    const bad = [...to, ...cc, ...bcc].find((a) => !EMAIL.test(a.address));
    if (bad) return fail(new Error(`"${bad.address}" isn't an email address.`), 400);
    if (to.length === 0) return fail(new Error("Add at least one recipient."), 400);
    const subject = String(form.get("subject") ?? "").slice(0, 500);
    const text = String(form.get("text") ?? "");
    const rawHtml = String(form.get("html") ?? "");
    const html = rawHtml.trim() ? cleanHtml(rawHtml) : undefined;
    if (!text.trim() && !subject.trim()) return fail(new Error("The message is empty."), 400);

    // Files already on the draft being sent, read back from the mailbox so they go out too.
    const draftRef = parseId(String(form.get("draftId") ?? ""));
    const keep = form.getAll("keepDraftFile").map(String).filter(Boolean);
    const attachments: OutgoingAttachment[] =
      draftRef && draftRef.mailbox === mailbox ? await draftAttachments(mailbox, draftRef.folder, draftRef.uid, keep) : [];
    let total = attachments.reduce((n, f) => n + Math.floor((f.content.length * 3) / 4), 0);
    if (total > MAX_TOTAL) return fail(new Error("Files over 4 MB in total can't be sent from here yet."), 413);
    for (const f of form.getAll("files")) {
      if (!(f instanceof File) || f.size === 0) continue;
      total += f.size;
      if (total > MAX_TOTAL) return fail(new Error("Files over 4 MB in total can't be sent from here yet."), 413);
      attachments.push({
        filename: f.name,
        contentType: f.type || "application/octet-stream",
        content: Buffer.from(await f.arrayBuffer()).toString("base64"),
      });
    }

    const replyRef = parseId(String(form.get("replyTo") ?? ""));
    const fwdRef = parseId(String(form.get("forwardOf") ?? ""));
    // A reply or forward must stay in the same mailbox as the original.
    const replyTo = replyRef && replyRef.mailbox === mailbox ? { folder: replyRef.folder, uid: replyRef.uid } : undefined;
    const forwardOf = fwdRef && fwdRef.mailbox === mailbox ? { folder: fwdRef.folder, uid: fwdRef.uid } : undefined;

    const nonce = String(form.get("nonce") ?? crypto.randomUUID());
    await sendMessage(
      { mailbox, to, cc, bcc, subject, text, html, attachments, replyTo, forwardOf },
      `hub-send/${nonce}`,
    );
    // Sending a draft removes it from Drafts. The mail has already gone, so a failure here
    // only leaves the draft behind; it doesn't make the send fail.
    let draftLeft = false;
    if (draftRef && draftRef.mailbox === mailbox) {
      try {
        await discardDraft(mailbox, draftRef.folder, draftRef.uid);
      } catch {
        draftLeft = true;
      }
    }
    return NextResponse.json({ ok: true, draftLeft });
  } catch (e) {
    return fail(e);
  }
}
