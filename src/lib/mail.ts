import "server-only";
import { MAILBOXES, aliasesHit, isConfigured, mailboxByKey, type MailboxConfig } from "./config";
import { hostinger, mailboxIdsFor, type HFolder, type HMessage } from "./hostinger";
import { ounerSource } from "./ouner-source";
import type {
  Address,
  Folder,
  FolderRole,
  ListQuery,
  MessageBody,
  MessageDetail,
  MessageSummary,
  OutgoingMessage,
} from "./types";
import { makeId } from "./types";

// One place that hides where each mailbox lives (Hostinger or the Ouner app).

type HostingerCtx = { token: string; id: string };

async function hctx(m: MailboxConfig): Promise<HostingerCtx> {
  if (m.source.kind !== "hostinger") throw new Error("not a Hostinger mailbox");
  const token = process.env[m.source.tokenEnv];
  if (!token) throw new Error(`${m.address} isn't connected yet (${m.source.tokenEnv}).`);
  const ids = await mailboxIdsFor(token);
  const id = ids.get(m.address);
  if (!id) throw new Error(`The Hostinger token in ${m.source.tokenEnv} doesn't cover ${m.address}.`);
  return { token, id };
}

function mustGet(key: string): MailboxConfig {
  const m = mailboxByKey(key);
  if (!m) throw new Error("Unknown mailbox");
  return m;
}

const SPECIAL: Record<string, FolderRole> = {
  "\\Sent": "sent",
  "\\Drafts": "drafts",
  "\\Archive": "archive",
  "\\All": "archive",
  "\\Trash": "trash",
  "\\Junk": "junk",
};

function roleOf(f: HFolder): FolderRole | undefined {
  if (f.path.toUpperCase() === "INBOX") return "inbox";
  if (f.specialUse && SPECIAL[f.specialUse]) return SPECIAL[f.specialUse];
  const n = f.name.toLowerCase();
  if (n === "sent" || n === "sent items" || n === "sent messages") return "sent";
  if (n === "archive") return "archive";
  if (n === "trash" || n === "deleted items") return "trash";
  if (n === "spam" || n === "junk") return "junk";
  if (n === "drafts") return "drafts";
  return undefined;
}

// Folder lists change rarely; keep them for a few minutes per server instance.
const folderCache = new Map<string, { at: number; folders: Folder[] }>();

async function hostingerFolders(m: MailboxConfig): Promise<Folder[]> {
  const hit = folderCache.get(m.key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.folders;
  const { token, id } = await hctx(m);
  const folders = (await hostinger.folders(token, id)).map((f) => ({
    path: f.path,
    name: f.name,
    role: roleOf(f),
    total: f.messageCount,
    unread: f.unreadCount,
  }));
  folderCache.set(m.key, { at: Date.now(), folders });
  return folders;
}

async function folderPath(m: MailboxConfig, role: FolderRole): Promise<string | undefined> {
  if (role === "inbox") return "INBOX";
  return (await hostingerFolders(m)).find((f) => f.role === role)?.path;
}

const addr = (a: { name?: string | null; address: string } | null | undefined): Address =>
  a ? { name: a.name ?? undefined, address: a.address } : { address: "" };

function fromHostinger(key: string, folder: string, h: HMessage): MessageSummary {
  const flags = h.flags ?? [];
  const address = mailboxByKey(key)?.address ?? "";
  return {
    id: makeId(key, folder, String(h.uid)),
    mailbox: key,
    folder,
    uid: String(h.uid),
    date: h.date,
    subject: h.subject || "(no subject)",
    from: addr(h.from),
    to: (h.to ?? []).map(addr),
    unread: h.unseen,
    flagged: flags.includes("\\Flagged"),
    answered: flags.includes("\\Answered"),
    hasAttachments: (h.attachments ?? []).some((a) => !a.inline),
    size: h.size,
    // To and Cc show which alias the sender used. Mail that reached an alias only
    // through Bcc carries no trace of it in these headers, so it shows no tag.
    aliases: aliasesHit(address, [...(h.to ?? []), ...(h.cc ?? [])]),
  };
}

export type MailboxStatus = {
  key: string;
  address: string;
  label: string;
  unit: string;
  color: string;
  connected: boolean;
  unread?: number;
  error?: string;
};

export async function mailboxStatuses(): Promise<MailboxStatus[]> {
  return Promise.all(
    MAILBOXES.map(async (m) => {
      const base = { key: m.key, address: m.address, label: m.label, unit: m.unit, color: m.color };
      if (!isConfigured(m)) return { ...base, connected: false };
      try {
        const folders = m.source.kind === "ouner" ? await ounerSource.folders() : await hostingerFolders(m);
        const inbox = folders.find((f) => f.role === "inbox");
        return { ...base, connected: true, unread: inbox?.unread ?? 0 };
      } catch (e) {
        return { ...base, connected: false, error: (e as Error).message };
      }
    }),
  );
}

async function listOne(m: MailboxConfig, q: ListQuery, fetchCount: number) {
  const role = q.folder ?? "inbox";
  if (m.source.kind === "ouner") return ounerSource.list(m.key, { ...q, page: 1, perPage: fetchCount });
  const { token, id } = await hctx(m);
  const path = await folderPath(m, role);
  if (!path) return { items: [], total: 0 };
  const criteria: Record<string, unknown> = {};
  const flags: string[] = [];
  if (q.flaggedOnly) flags.push("\\Flagged");
  if (flags.length) criteria.flags = flags;
  if (q.since) criteria.since = q.since.slice(0, 10);
  if (q.search) criteria.text = q.search;
  const needsSearch = Object.keys(criteria).length > 0;
  const res = needsSearch
    ? await hostinger.search(token, id, path, 1, fetchCount, criteria)
    : await hostinger.list(token, id, path, 1, fetchCount);
  let items = res.data.map((h) => fromHostinger(m.key, path, h));
  if (q.unreadOnly) items = items.filter((i) => i.unread);
  return { items, total: res.pagination.total };
}

/**
 * Newest first across the chosen mailboxes. Paging works on the merged list:
 * each mailbox is asked for enough of its newest messages to fill the page.
 */
export async function listMessages(
  q: ListQuery & { mailboxes?: string[] },
): Promise<{ items: MessageSummary[]; hasMore: boolean; errors: { mailbox: string; error: string }[] }> {
  const page = Math.max(1, q.page ?? 1);
  const perPage = Math.min(q.perPage ?? 40, 100);
  const want = page * perPage;
  const fetchCount = Math.min(want + 1, 100);
  const chosen = MAILBOXES.filter(
    (m) => isConfigured(m) && (!q.mailboxes?.length || q.mailboxes.includes(m.key)),
  );
  const errors: { mailbox: string; error: string }[] = [];
  const results = await Promise.all(
    chosen.map((m) =>
      listOne(m, q, fetchCount).catch((e: Error) => {
        errors.push({ mailbox: m.key, error: e.message });
        return { items: [] as MessageSummary[], total: 0 };
      }),
    ),
  );
  const merged = results
    .flatMap((r) => r.items)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const items = merged.slice((page - 1) * perPage, page * perPage);
  const hasMore = merged.length > page * perPage || results.some((r) => r.total > fetchCount);
  return { items, hasMore, errors };
}

export async function getMessage(
  key: string,
  folder: string,
  uid: string,
): Promise<{ detail: MessageDetail; body: MessageBody }> {
  const m = mustGet(key);
  if (m.source.kind === "ouner") return ounerSource.get(key, uid);
  const { token, id } = await hctx(m);
  const [h, body] = await Promise.all([
    hostinger.get(token, id, folder, uid),
    hostinger.text(token, id, folder, uid),
  ]);
  const s = fromHostinger(key, folder, h);
  return {
    detail: {
      ...s,
      cc: (h.cc ?? []).map(addr),
      bcc: (h.bcc ?? []).map(addr),
      messageId: h.messageId ?? undefined,
      inReplyTo: h.inReplyTo ?? undefined,
      attachments: (h.attachments ?? []).map((a) => ({
        id: a.id,
        filename: a.filename || "file",
        contentType: a.contentType,
        size: a.sizeBytes,
        inline: a.inline,
        contentId: a.contentId ?? undefined,
      })),
    },
    body: { text: body.text ?? undefined, html: body.html ?? undefined },
  };
}

export async function getAttachment(key: string, folder: string, uid: string, attachmentId: string) {
  const m = mustGet(key);
  if (m.source.kind === "ouner") return ounerSource.attachment(uid, attachmentId);
  const { token, id } = await hctx(m);
  return hostinger.attachment(token, id, folder, uid, attachmentId);
}

export async function setFlags(
  key: string,
  folder: string,
  uid: string,
  change: { seen?: boolean; flagged?: boolean },
) {
  const m = mustGet(key);
  if (m.source.kind === "ouner") return ounerSource.setFlags(key, uid, change);
  const { token, id } = await hctx(m);
  const add: string[] = [];
  const remove: string[] = [];
  if (change.seen !== undefined) (change.seen ? add : remove).push("\\Seen");
  if (change.flagged !== undefined) (change.flagged ? add : remove).push("\\Flagged");
  await hostinger.setFlags(token, id, folder, uid, add, remove);
  folderCache.delete(m.key);
}

export async function moveMessage(key: string, folder: string, uid: string, role: "archive" | "trash" | "inbox") {
  const m = mustGet(key);
  if (m.source.kind === "ouner") return ounerSource.move(uid, role);
  const { token, id } = await hctx(m);
  const target = await folderPath(m, role);
  if (!target) throw new Error(`${m.address} has no ${role} folder.`);
  await hostinger.move(token, id, folder, uid, target);
  folderCache.delete(m.key);
}

export async function sendMessage(msg: OutgoingMessage, idempotencyKey: string) {
  const m = mustGet(msg.mailbox);
  if (m.source.kind === "ouner") return ounerSource.send(msg, idempotencyKey);
  const { token, id } = await hctx(m);
  await hostinger.send(token, id, {
    to: msg.to.map((a) => a.address),
    cc: msg.cc.map((a) => a.address),
    bcc: msg.bcc.map((a) => a.address),
    displayName: process.env.HUB_DISPLAY_NAME || "Jose Villegas",
    subject: msg.subject,
    text: msg.text,
    html: msg.html,
    attachments: msg.attachments.map((a) => ({
      filename: a.filename,
      content: a.content,
      contentType: a.contentType,
      encoding: "base64",
    })),
    inReplyTo: msg.replyTo ? { uid: Number(msg.replyTo.uid), folder: msg.replyTo.folder } : undefined,
    forwardOf: msg.forwardOf ? { uid: Number(msg.forwardOf.uid), folder: msg.forwardOf.folder } : undefined,
  });
  folderCache.delete(m.key);
}
