import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { localFlags, setLocalFlag } from "./hub-db";
import type {
  AttachmentInfo,
  Folder,
  ListQuery,
  MessageBody,
  MessageDetail,
  MessageSummary,
  OutgoingMessage,
} from "./types";
import { makeId } from "./types";

// jose@ouner.io doesn't live on Hostinger. Its mail arrives through Cloudflare
// Email Routing into the Ouner app's database (tables mail_threads and
// mail_messages, files in the private "mail" bucket). The hub reads those rows
// for that one address and replies through Resend, the same way Ouner's team
// area does, so nothing in Ouner has to change.
//
// Here one conversation (thread) is one item in the inbox.

const ADDRESS = "jose@ouner.io";
const SENDER_NAME = "Jose · Ouner";

let client: SupabaseClient | null = null;
function db(): SupabaseClient {
  if (client) return client;
  const url = process.env.OUNER_SUPABASE_URL;
  const key = process.env.OUNER_SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("jose@ouner.io isn't connected yet (OUNER_SUPABASE_URL).");
  client = createClient(url, key, { auth: { persistSession: false } });
  return client;
}

type ThreadRow = {
  id: string;
  mailbox: string;
  contact_email: string;
  contact_name: string | null;
  subject: string;
  last_message_at: string;
  last_direction: "in" | "out";
  unread: boolean;
  archived: boolean;
};

type FileRef = { name: string; type: string; size: number; path: string };

function summary(key: string, t: ThreadRow, flagged: boolean, hasFiles = false): MessageSummary {
  const folder = t.archived ? "archive" : "inbox";
  return {
    id: makeId(key, folder, t.id),
    mailbox: key,
    folder,
    uid: t.id,
    date: t.last_message_at,
    subject: t.subject || "(no subject)",
    from: { name: t.contact_name ?? undefined, address: t.contact_email },
    to: [{ address: t.mailbox }],
    unread: t.unread,
    flagged,
    answered: t.last_direction === "out",
    hasAttachments: hasFiles,
    aliases: [],
  };
}

export const ounerSource = {
  async folders(): Promise<Folder[]> {
    const q = (archived: boolean) =>
      db()
        .from("mail_threads")
        .select("id, unread", { count: "exact" })
        .eq("mailbox", ADDRESS)
        .eq("archived", archived);
    const [inbox, archive] = await Promise.all([q(false), q(true)]);
    const unread = (inbox.data ?? []).filter((r) => r.unread).length;
    return [
      { path: "inbox", name: "Inbox", role: "inbox", total: inbox.count ?? 0, unread },
      { path: "archive", name: "Archive", role: "archive", total: archive.count ?? 0, unread: 0 },
    ];
  },

  async list(key: string, q: ListQuery): Promise<{ items: MessageSummary[]; total: number }> {
    const role = q.folder ?? "inbox";
    if (role !== "inbox" && role !== "archive") return { items: [], total: 0 };
    const page = q.page ?? 1;
    const perPage = q.perPage ?? 30;
    let query = db()
      .from("mail_threads")
      .select("*", { count: "exact" })
      .eq("mailbox", ADDRESS)
      .eq("archived", role === "archive")
      .order("last_message_at", { ascending: false })
      .range((page - 1) * perPage, page * perPage - 1);
    if (q.unreadOnly) query = query.eq("unread", true);
    if (q.since) query = query.gte("last_message_at", q.since);
    if (q.search) {
      const s = q.search.replace(/[%,()]/g, " ").trim();
      query = query.or(`subject.ilike.%${s}%,contact_email.ilike.%${s}%,contact_name.ilike.%${s}%`);
    }
    const { data, count, error } = await query;
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as ThreadRow[];
    const flags = await localFlags(key, rows.map((r) => r.id));
    let items = rows.map((r) => summary(key, r, flags.has(r.id)));
    if (q.flaggedOnly) items = items.filter((i) => i.flagged);
    return { items, total: count ?? items.length };
  },

  async get(key: string, uid: string): Promise<{ detail: MessageDetail; body: MessageBody }> {
    const { data: t, error } = await db()
      .from("mail_threads")
      .select("*")
      .eq("id", uid)
      .eq("mailbox", ADDRESS)
      .maybeSingle();
    if (error || !t) throw new Error("Conversation not found.");
    const { data: msgs } = await db()
      .from("mail_messages")
      .select("id, direction, from_email, from_name, to_email, subject, body_text, message_id, attachments, created_at")
      .eq("thread_id", uid)
      .order("created_at", { ascending: true });
    const list = msgs ?? [];
    const attachments: AttachmentInfo[] = [];
    for (const m of list) {
      for (const f of (m.attachments ?? []) as FileRef[]) {
        attachments.push({
          id: f.path,
          filename: f.name,
          contentType: f.type || "application/octet-stream",
          size: f.size ?? 0,
          inline: false,
        });
      }
    }
    // The conversation reads top to bottom, oldest first.
    const text = list
      .map((m) => {
        const who = m.direction === "out" ? `${SENDER_NAME} <${ADDRESS}>` : `${m.from_name ?? ""} <${m.from_email}>`.trim();
        const when = new Date(m.created_at).toUTCString();
        return `${who} · ${when}\n\n${m.body_text ?? ""}`;
      })
      .join("\n\n────────────\n\n");
    const lastIn = [...list].reverse().find((m) => m.direction === "in");
    const flags = await localFlags(key, [uid]);
    const base = summary(key, t as ThreadRow, flags.has(uid), attachments.length > 0);
    return {
      detail: {
        ...base,
        cc: [],
        bcc: [],
        messageId: lastIn?.message_id ?? undefined,
        attachments,
      },
      body: { text },
    };
  },

  async attachment(uid: string, attachmentId: string): Promise<Response> {
    // Only files that belong to this conversation can be opened.
    const { data: msgs } = await db()
      .from("mail_messages")
      .select("attachments, mail_threads!inner(mailbox)")
      .eq("thread_id", uid)
      .eq("mail_threads.mailbox", ADDRESS);
    const file = (msgs ?? [])
      .flatMap((m) => (m.attachments ?? []) as FileRef[])
      .find((f) => f.path === attachmentId);
    if (!file) return new Response("Not found", { status: 404 });
    const { data, error } = await db().storage.from("mail").download(file.path);
    if (error || !data) return new Response("Not found", { status: 404 });
    return new Response(data, { headers: { "Content-Type": file.type || "application/octet-stream" } });
  },

  async setFlags(key: string, uid: string, change: { seen?: boolean; flagged?: boolean }) {
    if (change.seen !== undefined) {
      await db().from("mail_threads").update({ unread: !change.seen }).eq("id", uid).eq("mailbox", ADDRESS);
    }
    if (change.flagged !== undefined) await setLocalFlag(key, uid, change.flagged);
  },

  // Compare and update in one statement so a newer reply stops an archive.
  async checkedArchive(item: { uid: string; from: string; date: string }, archived: boolean, dryRun: boolean) {
    const table = db().from("mail_threads");
    const query = dryRun ? table.select("id") : table.update({ archived }).select("id");
    const { data, error } = await query.eq("mailbox", ADDRESS).eq("id", item.uid)
      .eq("contact_email", item.from).eq("last_message_at", item.date).eq("archived", !archived);
    if (error) return dryRun ? "unavailable_relist" : "unknown_relist";
    if (data?.length !== 1) return "identity_mismatch";
    return dryRun ? "eligible" : "moved";
  },

  async move(uid: string, role: "archive" | "inbox" | "trash") {
    // Ouner has no trash: archiving is the closest, and the conversation stays recoverable.
    await db()
      .from("mail_threads")
      .update({ archived: role !== "inbox" })
      .eq("id", uid)
      .eq("mailbox", ADDRESS);
  },

  async send(msg: OutgoingMessage, idempotencyKey: string) {
    const key = process.env.RESEND_API_KEY;
    if (!key) throw new Error("Sending from jose@ouner.io needs RESEND_API_KEY.");
    let threadId: string | null = null;
    let headers: Record<string, string> | undefined;
    if (msg.replyTo) {
      threadId = msg.replyTo.uid;
      const { data: last } = await db()
        .from("mail_messages")
        .select("message_id, refs")
        .eq("thread_id", threadId)
        .eq("direction", "in")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (last?.message_id) {
        const refs = [...((last.refs as string[] | null) ?? []).filter((r) => r !== last.message_id), last.message_id];
        headers = { "In-Reply-To": last.message_id, References: refs.slice(-10).join(" ") };
      }
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        from: `${SENDER_NAME} <${ADDRESS}>`,
        to: msg.to.map((a) => a.address),
        cc: msg.cc.length ? msg.cc.map((a) => a.address) : undefined,
        bcc: msg.bcc.length ? msg.bcc.map((a) => a.address) : undefined,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        headers,
        attachments: msg.attachments.length
          ? msg.attachments.map((a) => ({ filename: a.filename, content: a.content, content_type: a.contentType }))
          : undefined,
      }),
    });
    if (!res.ok) throw new Error("Resend didn't accept the message. Nothing was sent.");
    // Record it in the conversation so Ouner's team area shows the reply too.
    if (threadId) {
      await db().from("mail_messages").insert({
        thread_id: threadId,
        direction: "out",
        from_email: ADDRESS,
        to_email: msg.to[0]?.address ?? "",
        subject: msg.subject.slice(0, 500),
        body_text: msg.text.slice(0, 200000),
      });
      await db()
        .from("mail_threads")
        .update({ last_message_at: new Date().toISOString(), last_direction: "out", unread: false })
        .eq("id", threadId);
    }
  },
};
