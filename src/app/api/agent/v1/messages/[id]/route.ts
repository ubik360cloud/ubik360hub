import { NextResponse } from "next/server";
import { agentGuard } from "@/lib/agent";
import { getMessage } from "@/lib/mail";
import { hostinger, mailboxIdsFor } from "@/lib/hostinger";
import { mailboxByKey } from "@/lib/config";
import { parseId } from "@/lib/types";

/**
 * GET /api/agent/v1/messages/{id}: one message with its plain text.
 * Reading through this API does NOT mark the mail as read, so Jose's
 * inbox still shows what he hasn't opened himself.
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = agentGuard(request);
  if (blocked) return blocked;
  const ref = parseId(decodeURIComponent((await ctx.params).id));
  if (!ref) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  try {
    const wasUnread = await isUnread(ref.mailbox, ref.folder, ref.uid);
    const { detail, body } = await getMessage(ref.mailbox, ref.folder, ref.uid);
    if (wasUnread) await keepUnread(ref.mailbox, ref.folder, ref.uid);
    const text =
      body.text ??
      (body.html ?? "")
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<br\s*\/?>|<\/p>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/[ \t]+/g, " ")
        .trim();
    return NextResponse.json({
      message: { ...detail, unread: wasUnread, attachments: detail.attachments.map(({ id, filename, contentType, size }) => ({ id, filename, contentType, size })) },
      text: text.slice(0, 50000),
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

// Fetching a message's text on IMAP can set \Seen. Put the unread state back if it was there.
async function isUnread(key: string, folder: string, uid: string) {
  const m = mailboxByKey(key);
  if (!m || m.source.kind !== "hostinger") return false;
  const token = process.env[m.source.tokenEnv]!;
  const id = (await mailboxIdsFor(token)).get(m.address)!;
  return (await hostinger.get(token, id, folder, uid)).unseen;
}
async function keepUnread(key: string, folder: string, uid: string) {
  const m = mailboxByKey(key);
  if (!m || m.source.kind !== "hostinger") return;
  const token = process.env[m.source.tokenEnv]!;
  const id = (await mailboxIdsFor(token)).get(m.address)!;
  await hostinger.setFlags(token, id, folder, uid, [], ["\\Seen"]);
}
