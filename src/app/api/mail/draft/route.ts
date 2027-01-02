import { NextResponse } from "next/server";
import { mailboxByKey } from "@/lib/config";
import { fail, guard } from "@/lib/http";
import { cleanHtml } from "@/lib/html";
import { draftAttachments, saveDraft } from "@/lib/mail";
import type { Address } from "@/lib/types";
import { parseId } from "@/lib/types";

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

function parseList(v: unknown): Address[] {
  return (Array.isArray(v) ? v.join(",") : String(v ?? ""))
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/^(.*)<([^>]+)>$/);
      return m ? { name: m[1].trim().replace(/^"|"$/g, "") || undefined, address: m[2].trim() } : { address: s };
    });
}

// Saves (or replaces) a draft in the mailbox's Drafts folder. Nothing is sent.
export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  try {
    const b = (await request.json()) as Record<string, unknown>;
    const mailbox = String(b.mailbox ?? "");
    if (!mailboxByKey(mailbox)) return fail(new Error("Pick the mailbox for this draft."), 400);
    const to = parseList(b.to);
    const cc = parseList(b.cc);
    const bcc = parseList(b.bcc);
    const bad = [...to, ...cc, ...bcc].find((a) => !EMAIL.test(a.address));
    if (bad) return fail(new Error(`"${bad.address}" isn't an email address.`), 400);
    const files = Array.isArray(b.attachments) ? (b.attachments as Record<string, unknown>[]) : [];
    const attachments = files.map((f) => ({
      filename: String(f.filename ?? "file").slice(0, 200),
      contentType: String(f.contentType ?? "application/octet-stream"),
      content: String(f.content ?? ""),
    }));
    const ref = parseId(String(b.draftId ?? ""));
    // Saving over a draft keeps the files it already had (read before it is replaced).
    const keep = Array.isArray(b.keepDraftFiles) ? b.keepDraftFiles.map(String).filter(Boolean) : [];
    if (ref && ref.mailbox === mailbox) attachments.unshift(...(await draftAttachments(mailbox, ref.folder, ref.uid, keep)));
    const bytes = attachments.reduce((n, f) => n + Math.floor((f.content.length * 3) / 4), 0);
    if (bytes > 4 * 1024 * 1024) return fail(new Error("Files on a draft can add up to 4 MB at most."), 400);
    const saved = await saveDraft({
      mailbox,
      to,
      cc,
      bcc,
      subject: String(b.subject ?? "").slice(0, 500),
      text: String(b.text ?? ""),
      html: typeof b.html === "string" && b.html.trim() ? cleanHtml(b.html) : undefined,
      attachments,
      replace: ref && ref.mailbox === mailbox ? { folder: ref.folder, uid: ref.uid } : undefined,
    });
    return NextResponse.json({ ok: true, id: saved.id, mailbox, folder: saved.folder, uid: saved.uid });
  } catch (e) {
    return fail(e);
  }
}
