import "server-only";
import { MAILBOXES, aliasesHit, isConfigured, mailboxByKey, senderFor, usesPenName, type MailboxConfig } from "./config";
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
  OutgoingAttachment,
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

async function listOne(m: MailboxConfig, q: ListQuery & { agentList?: boolean }, fetchCount: number) {
  const role = q.folder ?? "inbox";
  if (q.agentList && (role === "trash" || role === "junk")) {
    if (m.source.kind !== "hostinger") throw new Error("Folder unsupported");
    const matches = (await hostingerFolders(m)).filter(f => f.role === role);
    if (matches.length !== 1) throw new Error("Missing or ambiguous folder");
    q = { ...q, folderPath: matches[0].path };
  }
  if (m.source.kind === "ouner") {
    if (q.folderPath) return { items: [], total: 0 };
    return ounerSource.list(m.key, { ...q, page: 1, perPage: fetchCount });
  }
  const { token, id } = await hctx(m);
  const path = q.folderPath ?? (await folderPath(m, role));
  if (!path) return { items: [], total: 0 };
  const criteria: Record<string, unknown> = {};
  const flags: string[] = [];
  if (q.flaggedOnly) flags.push("\\Flagged");
  if (flags.length) criteria.flags = flags;
  if (q.since) criteria.since = q.since.slice(0, 10);
  if (q.search) criteria.text = q.search;
  const needsSearch = Object.keys(criteria).length > 0;
  const fetchPage = (page: number, perPage: number) =>
    needsSearch
      ? hostinger.search(token, id, path, page, perPage, criteria)
      : hostinger.list(token, id, path, page, perPage);
  if (!q.unreadOnly) {
    const size = Math.min(fetchCount, 100);
    const res = await fetchPage(1, size);
    for (let i = 2; i <= Math.ceil(fetchCount / size) && res.data.length < res.pagination.total; i++) {
      res.data.push(...(await fetchPage(i, size)).data);
    }
    return { items: res.data.map((h) => fromHostinger(m.key, path, h)), total: res.pagination.total };
  }
  // The API can't search for unread mail, so look back through the folder page by page
  // until we have enough unread messages, or as many as the folder says it holds.
  // Without this, unread mail older than the newest few dozen never showed up.
  const expected = (await hostingerFolders(m)).find((f) => f.path === path)?.unread;
  const unread: MessageSummary[] = [];
  let more = false;
  for (let page = 1; page <= 10; page++) {
    const res = await fetchPage(page, 100);
    for (const h of res.data) if (h.unseen) unread.push(fromHostinger(m.key, path, h));
    more = page * 100 < res.pagination.total;
    if (!more || unread.length >= fetchCount || (expected !== undefined && unread.length >= expected)) break;
  }
  return { items: unread, total: more && unread.length >= fetchCount ? fetchCount + 1 : unread.length };
}

/**
 * Newest first across the chosen mailboxes. Paging works on the merged list:
 * each mailbox is asked for enough of its newest messages to fill the page.
 */
export async function listMessages(
  q: ListQuery & { agentList?: boolean; mailboxes?: string[] },
): Promise<{ items: MessageSummary[]; hasMore: boolean; errors: { mailbox: string; error: string }[] }> {
  const page = Math.max(1, q.page ?? 1);
  const perPage = Math.min(q.perPage ?? 40, 100);
  const want = page * perPage;
  const fetchCount = q.agentList ? want : Math.min(want + 1, 100);
  const chosen = MAILBOXES.filter(
    (m) => isConfigured(m) && (!q.mailboxes?.length || q.mailboxes.includes(m.key)),
  );
  const errors: { mailbox: string; error: string }[] = [];
  const results = await Promise.all(
    chosen.map((m) =>
      listOne(m, q, fetchCount).catch((e: Error) => {
        errors.push({ mailbox: m.key, error: q.agentList ? (["Folder unsupported", "Missing or ambiguous folder"].includes(e.message) ? e.message : "List failed") : e.message });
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

/**
 * The files on a saved draft, read back as attachments, so an edit, a save or a send keeps
 * them. `keep` names the files (by file name) that are still wanted. Only a message in a
 * Drafts folder gives up its files this way.
 */
export async function draftAttachments(key: string, folder: string, uid: string, keep: string[]): Promise<OutgoingAttachment[]> {
  if (!keep.length) return [];
  if (!/draft/i.test(folder)) throw new Error("Files can only be carried over from a draft.");
  const { detail } = await getMessage(key, folder, uid);
  const wanted = new Set(keep);
  const out: OutgoingAttachment[] = [];
  for (const a of detail.attachments) {
    if ((a.inline && a.contentId) || !wanted.has(a.filename)) continue;
    const res = await getAttachment(key, folder, uid, a.id);
    if (!res.ok) throw new Error(`Couldn't read ${a.filename} from the draft. Nothing was sent or saved.`);
    out.push({
      filename: a.filename,
      contentType: a.contentType || res.headers.get("content-type") || "application/octet-stream",
      content: Buffer.from(await res.arrayBuffer()).toString("base64"),
    });
  }
  return out;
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

/**
 * One action on many messages from the same mailbox and folder, using the Mail API's
 * bulk calls (100 UIDs a call). Returns the UIDs that failed, with why.
 */
export async function actOnMany(
  key: string,
  folder: string,
  uids: string[],
  action: { move: "archive" | "trash" | "inbox" } | { seen?: boolean; flagged?: boolean },
): Promise<{ uid: string; error: string }[]> {
  const m = mustGet(key);
  if (m.source.kind === "ouner") {
    const failed: { uid: string; error: string }[] = [];
    for (const uid of uids) {
      try {
        if ("move" in action) await moveMessage(key, folder, uid, action.move);
        else await setFlags(key, folder, uid, action);
      } catch (e) {
        failed.push({ uid, error: (e as Error).message });
      }
    }
    return failed;
  }
  const { token, id } = await hctx(m);
  const nums = uids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const failed: { uid: string; error: string }[] = uids
    .filter((u) => !nums.includes(Number(u)))
    .map((uid) => ({ uid, error: "Bad message id" }));
  let target: string | undefined;
  const add: string[] = [];
  const remove: string[] = [];
  if ("move" in action) {
    target = await folderPath(m, action.move);
    if (!target) return uids.map((uid) => ({ uid, error: `${m.address} has no ${action.move} folder.` }));
  } else {
    if (action.seen !== undefined) (action.seen ? add : remove).push("\\Seen");
    if (action.flagged !== undefined) (action.flagged ? add : remove).push("\\Flagged");
    if (!add.length && !remove.length) return failed;
  }
  for (let i = 0; i < nums.length; i += 100) {
    const chunk = nums.slice(i, i + 100);
    try {
      if (target) {
        await hostinger.moveMany(token, id, folder, chunk, target);
      } else {
        const r = await hostinger.setFlagsMany(token, id, folder, chunk, add, remove);
        for (const f of r?.data?.failed ?? []) failed.push({ uid: String(f.uid), error: f.error || "Not updated" });
      }
    } catch (e) {
      for (const n of chunk) failed.push({ uid: String(n), error: (e as Error).message });
    }
  }
  folderCache.delete(m.key);
  return failed;
}

/** Every folder of one mailbox, with its role where it has one. */
export async function listFolders(key: string): Promise<Folder[]> {
  const m = mustGet(key);
  return m.source.kind === "ouner" ? ounerSource.folders() : hostingerFolders(m);
}

/** Finds a folder by role ("inbox", "archive"...), path or name, case ignored. */
export async function findFolder(key: string, wanted: string): Promise<Folder | undefined> {
  const w = wanted.trim().toLowerCase();
  const folders = await listFolders(key);
  return (
    folders.find((f) => f.role === w) ??
    folders.find((f) => f.path.toLowerCase() === w) ??
    folders.find((f) => f.name.toLowerCase() === w)
  );
}

/** Makes a folder in a Hostinger mailbox. Returns it, or the one that already had that name. */
export async function createFolder(key: string, name: string): Promise<{ folder: Folder; created: boolean }> {
  const m = mustGet(key);
  if (m.source.kind === "ouner") throw new Error(`${m.address} has only Inbox and Archive; it can't have folders of its own.`);
  const clean = name.trim();
  if (!clean || clean.length > 100) throw new Error("A folder name needs 1 to 100 characters.");
  const existing = await findFolder(key, clean);
  if (existing) return { folder: existing, created: false };
  const { token, id } = await hctx(m);
  await hostinger.createFolder(token, id, clean);
  folderCache.delete(m.key);
  const made = await findFolder(key, clean);
  if (!made) throw new Error(`The folder "${clean}" was asked for, but ${m.address} doesn't list it yet.`);
  return { folder: made, created: true };
}

/**
 * Moves messages of one mailbox and folder into another of its folders (any folder, not only
 * Inbox, Archive or Trash). Returns the UIDs that failed, with why.
 */
export async function moveToFolder(
  key: string,
  folder: string,
  uids: string[],
  target: Folder,
): Promise<{ uid: string; error: string }[]> {
  const m = mustGet(key);
  if (m.source.kind === "ouner") {
    const role = target.role === "inbox" || target.role === "archive" ? target.role : undefined;
    if (!role) return uids.map((uid) => ({ uid, error: `${m.address} has only Inbox and Archive.` }));
    return actOnMany(key, folder, uids, { move: role });
  }
  if (target.path === folder) return [];
  const { token, id } = await hctx(m);
  const nums = uids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const failed = uids.filter((u) => !nums.includes(Number(u))).map((uid) => ({ uid, error: "Bad message id" }));
  for (let i = 0; i < nums.length; i += 100) {
    const chunk = nums.slice(i, i + 100);
    try {
      await hostinger.moveMany(token, id, folder, chunk, target.path);
    } catch (e) {
      for (const n of chunk) failed.push({ uid: String(n), error: (e as Error).message });
    }
  }
  folderCache.delete(m.key);
  return failed;
}

/** Deletes messages for good. Only allowed for messages already in the mailbox's Trash. */
export async function deleteFromTrash(key: string, folder: string, uids: string[]): Promise<{ uid: string; error: string }[]> {
  const m = mustGet(key);
  if (m.source.kind === "ouner") return uids.map((uid) => ({ uid, error: `${m.address} has no Trash; mail there can only be archived.` }));
  const trash = await folderPath(m, "trash");
  if (!trash || trash !== folder) return uids.map((uid) => ({ uid, error: "Only mail already in Trash can be deleted for good." }));
  const { token, id } = await hctx(m);
  const failed: { uid: string; error: string }[] = [];
  for (const uid of uids) {
    try {
      await hostinger.deleteMessage(token, id, folder, uid);
    } catch (e) {
      failed.push({ uid, error: (e as Error).message });
    }
  }
  folderCache.delete(m.key);
  return failed;
}

export async function sendMessage(msg: OutgoingMessage, idempotencyKey: string) {
  const m = mustGet(msg.mailbox);
  if (m.source.kind === "ouner") return ounerSource.send(msg, idempotencyKey);
  const { token, id } = await hctx(m);
  await hostinger.send(token, id, {
    to: msg.to.map((a) => a.address),
    cc: msg.cc.map((a) => a.address),
    bcc: msg.bcc.map((a) => a.address),
    // 360 Print Studio mail always goes out as Manny Torres; HUB_DISPLAY_NAME can't change that.
    displayName: usesPenName(m) ? senderFor(m).name : process.env.HUB_DISPLAY_NAME || senderFor(m).name,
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

// ---------- Drafts ----------

export type DraftInput = {
  mailbox: string;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  text: string;
  html?: string;
  /** Files to put on the draft, base64-encoded (e.g. the invoice PDF the 360PS admin hands over). */
  attachments?: { filename: string; contentType: string; content: string }[];
  /** The draft being replaced, when editing one: its folder and uid. */
  replace?: { folder: string; uid: string };
};

/**
 * Saves a draft in the mailbox's own Drafts folder; nothing is sent. Editing replaces the old
 * draft, and the saved draft gets a new uid, so the returned id is the one to use next.
 */
export async function saveDraft(d: DraftInput): Promise<{ id: string; folder: string; uid: string }> {
  const m = mustGet(d.mailbox);
  if (m.source.kind === "ouner") throw new Error(`${m.address} can't keep drafts in the hub yet.`);
  const { token, id } = await hctx(m);
  const body = {
    to: d.to.map((a) => a.address),
    cc: d.cc.map((a) => a.address),
    bcc: d.bcc.map((a) => a.address),
    displayName: usesPenName(m) ? senderFor(m).name : process.env.HUB_DISPLAY_NAME || senderFor(m).name,
    subject: d.subject,
    text: d.text,
    ...(d.html ? { html: d.html } : {}),
    ...(d.attachments?.length
      ? {
          attachments: d.attachments.map((f) => ({
            filename: f.filename,
            content: f.content,
            contentType: f.contentType,
            encoding: "base64",
          })),
        }
      : {}),
  };
  const drafts = await folderPath(m, "drafts");
  const saved =
    d.replace && drafts && d.replace.folder === drafts
      ? await hostinger.updateDraft(token, id, d.replace.uid, body)
      : await hostinger.createDraft(token, id, body);
  folderCache.delete(m.key);
  const uid = String(saved.uid);
  return { id: makeId(m.key, saved.folder, uid), folder: saved.folder, uid };
}

/** Removes a draft once it has been sent. Only touches mail in the mailbox's Drafts folder. */
export async function discardDraft(key: string, folder: string, uid: string): Promise<void> {
  const m = mustGet(key);
  if (m.source.kind === "ouner") return;
  const drafts = await folderPath(m, "drafts");
  if (!drafts || folder !== drafts) return;
  const { token, id } = await hctx(m);
  await hostinger.deleteMessage(token, id, folder, uid);
  folderCache.delete(m.key);
}

// ---------- Conversation reading for Write with AI ----------

export type ThreadEntry = { from: string; date: string; mine: boolean; text: string };

const SUBJECT_PREFIX = /^\s*((re|fwd?|fw|aw|rv|res|tr)\s*(\[\d+\])?\s*:\s*)+/i;

export function baseSubject(subject: string): string {
  return subject.replace(SUBJECT_PREFIX, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Plain text of a body, without the quoted history that each reply carries along. */
export function freshText(body: MessageBody): string {
  let t = body.text ?? (body.html ?? "")
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
  const cut = t.search(
    /\n\s*(On .{4,200}wrote:|El .{4,200}escribi[oó]:|-{2,}\s*(Original Message|Mensaje original|Forwarded message)\s*-{2,}|From: .+\n\s*(Sent|Date|Enviado|Fecha):)/i,
  );
  if (cut > 0) t = t.slice(0, cut);
  return t
    .split("\n")
    .filter((l) => !/^\s*>/.test(l))
    .join("\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The conversation a message belongs to, oldest first, ending with that message.
 * Looks in the inbox and the Sent folder for mail with the same subject that
 * involves the same other person. If anything goes wrong it falls back to the one message.
 */
export async function getThread(key: string, folder: string, uid: string, max = 8): Promise<ThreadEntry[]> {
  const m = mustGet(key);
  const own = m.address.toLowerCase();
  const { detail, body } = await getMessage(key, folder, uid);
  const show = (a: Address) => (a.name ? `${a.name} <${a.address}>` : a.address);
  const isMine = (a: Address) => a.address.toLowerCase() === own;
  const current: ThreadEntry = { from: show(detail.from), date: detail.date, mine: isMine(detail.from), text: freshText(body) };
  const base = baseSubject(detail.subject);
  if (m.source.kind !== "hostinger" || base.length < 3 || base === "(no subject)") return [current];

  const others = new Set(
    [detail.from, ...detail.to, ...detail.cc].map((a) => a.address.toLowerCase()).filter((a) => a && a !== own),
  );
  try {
    const { token, id } = await hctx(m);
    const paths = ["INBOX", await folderPath(m, "sent")].filter((p): p is string => Boolean(p));
    const query = detail.subject.replace(SUBJECT_PREFIX, "").trim().slice(0, 120);
    const found = await Promise.all(
      paths.map((p) =>
        hostinger
          .search(token, id, p, 1, 30, { text: query })
          .then((r) => r.data.map((h) => ({ path: p, h })))
          .catch(() => [] as { path: string; h: HMessage }[]),
      ),
    );
    const seen = new Set<string>([`${folder}:${uid}`]);
    const related = found
      .flat()
      .filter(({ path, h }) => {
        const k = `${path}:${h.uid}`;
        if (seen.has(k)) return false;
        seen.add(k);
        if (baseSubject(h.subject ?? "") !== base) return false;
        if (Date.parse(h.date) > Date.parse(detail.date)) return false;
        const people = [h.from, ...(h.to ?? []), ...(h.cc ?? [])]
          .filter(Boolean)
          .map((a) => (a as { address: string }).address.toLowerCase());
        return people.some((a) => others.has(a));
      })
      .sort((a, b) => Date.parse(b.h.date) - Date.parse(a.h.date))
      .slice(0, max - 1);
    const earlier = await Promise.all(
      related.map(async ({ path, h }) => {
        const b = await hostinger.text(token, id, path, String(h.uid)).catch(() => ({ text: null, html: null }));
        const from = addr(h.from);
        return {
          from: show(from),
          date: h.date,
          mine: isMine(from),
          text: freshText({ text: b.text ?? undefined, html: b.html ?? undefined }),
        };
      }),
    );
    return [...earlier.reverse(), current];
  } catch {
    return [current];
  }
}

// Only operate on the exact Hostinger UID in the expected folder. Ouner
// conversations have no Trash and must never go through its archive fallback.
export async function cleanupOne(
  item: { mailbox: string; folder: string; uid: string; from: string; date: string },
  action: "trash" | "restore" | "archive" | "unarchive",
  dryRun: boolean,
  before?: string,
) {
  const m = mailboxByKey(item.mailbox);
  if (!m || !isConfigured(m)) return "unsupported";
  if (action === "archive" && !(Date.parse(item.date) < Date.parse(before + "T00:00:00-05:00")))
    return "outside_cutoff";
  if (m.source.kind === "ouner") {
    if (action !== "archive" && action !== "unarchive") return "unsupported";
    if (item.folder !== (action === "archive" ? "inbox" : "archive")) return "folder_mismatch";
    return ounerSource.checkedArchive(item, action === "archive", dryRun);
  }
  if (!/^[1-9]\d{0,9}$/.test(item.uid)) return "unsupported";
  const { token, id } = await hctx(m);
  const folders = await hostinger.folders(token, id);
  const source = folders.filter(f => f.path === item.folder);
  const role = source.length === 1 && roleOf(source[0]);
  const destination = action === "trash" || action === "archive" ? action : "inbox";
  const expected = action === "restore" ? "trash" : action === "unarchive" ? "archive" : "inbox";
  const targets = folders.filter(f => roleOf(f) === destination);
  if (targets.length !== 1 || targets[0].path === item.folder ||
      role !== expected || folders.filter(f => roleOf(f) === expected).length !== 1) return "folder_mismatch";

  const h = await hostinger.get(token, id, item.folder, item.uid);
  if (String(h.uid) !== item.uid || h.date !== item.date || h.from?.address !== item.from)
    return "identity_mismatch";
  if (action === "trash" && /4over|sinalite|ink\s*router|farheap|360printstudio|order|invoice|statement|shipment|payment|security|receipt|approval|proof|billing|overdue/i.test(item.from + " " + h.subject))
    return "protected";
  if (dryRun) return "eligible";
  try {
    await hostinger.move(token, id, item.folder, item.uid, targets[0].path);
    return "moved";
  } catch {
    // A lost response may hide a successful move. Never guess a new UID.
    return "unknown_relist";
  }
}

// Agent deletion never uses cached folder roles or the Ouner archive fallback.
export async function inspectTrash(item: { mailbox: string; folder: string; uid: string; from: string; date: string; size: number }) {
  const m = mustGet(item.mailbox);
  if (m.source.kind !== "hostinger" || !isConfigured(m)) throw Error("unsupported");
  const { token, id } = await hctx(m);
  const folders = await hostinger.folders(token, id);
  const targets = folders.filter(f => roleOf(f) === "trash");
  const target = targets[0];
  if (targets.length !== 1 || target.path !== item.folder ||
      folders.filter(f => f.path === item.folder).length !== 1 ||
      target.specialUse !== "\\Trash" || !/^(INBOX[./])?(Trash|Deleted Items)$/i.test(target.path))
    throw Error("unverified trash");
  const h = await hostinger.get(token, id, target.path, item.uid);
  if (h.path !== target.path || String(h.uid) !== item.uid || h.date !== item.date ||
      h.from?.address !== item.from || h.size !== item.size || !h.messageId?.trim())
    throw Error("identity changed");
  return {
    address: m.address, subject: h.subject ?? "(no subject)",
    identity: [id, h.messageId, h.subject, h.unseen, h.flags],
    remove: async () => {
      folderCache.delete(m.key);
      await hostinger.deleteMessage(token, id, target.path, item.uid);
    },
  };
}
