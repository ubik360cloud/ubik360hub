import "server-only";
import { MAILBOXES, isConfigured, mailboxByKey, senderFor, usesPenName, type BusinessUnit } from "../config";
import { hostinger, mailboxIdsFor } from "../hostinger";
import {
  actOnMany,
  createFolder,
  deleteFromTrash,
  findFolder,
  freshText,
  getAttachment,
  getMessage,
  getThread,
  listFolders,
  listMessages,
  mailboxStatuses,
  moveToFolder,
  saveDraft,
  sendMessage,
} from "../mail";
import type { Address, FolderRole, MessageSummary } from "../types";
import { parseId } from "../types";

// The tools Claude gets through the connector. Reading never marks mail as read.
// Claude can reply, send, save drafts, make folders, move mail between folders, mark it read or unread,
// and delete it. Deleting moves mail to Trash; only mail already in Trash can be deleted for
// good. Claude asks Jose before each send and each delete; the hub only carries them out.

type Json = Record<string, unknown>;
export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean; structuredContent?: Json };

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const mailboxKeys = MAILBOXES.map((m) => m.key);

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const SEND = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const ORGANIZE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const DELETE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
const ids = { type: "array", items: { type: "string" }, minItems: 1, maxItems: 500, description: "Message ids from search_messages." };

export const TOOLS = [
  {
    name: "list_mailboxes",
    title: "List mailboxes",
    description:
      "The business mailboxes in Ubik360Hub, with each one's key, address, business unit (Ubik360, Ouner, 360 Print Studio), whether it's connected and its unread count in the inbox.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ,
  },
  {
    name: "search_messages",
    title: "Search messages",
    description:
      "Lists messages newest first across the chosen mailboxes (all by default). Returns summaries with an id for read_message. Doesn't mark anything as read.",
    inputSchema: {
      type: "object",
      properties: {
        mailboxes: { type: "array", items: { type: "string", enum: mailboxKeys }, description: "Mailbox keys from list_mailboxes. Default: all." },
        folder: {
          type: "string",
          default: "inbox",
          description: "inbox, sent, drafts, archive, junk, trash, or the name or path of any folder from list_folders.",
        },
        since: { type: "string", description: "Only mail received on or after this day, YYYY-MM-DD." },
        unread_only: { type: "boolean", default: false },
        flagged_only: { type: "boolean", default: false },
        query: { type: "string", description: "Words to find in the sender, subject or text." },
        page: { type: "integer", minimum: 1, default: 1 },
        per_page: { type: "integer", minimum: 1, maximum: 50, default: 25 },
      },
      additionalProperties: false,
    },
    annotations: READ,
  },
  {
    name: "read_message",
    title: "Read a message",
    description:
      "One message with its plain text, recipients and attachment names. Leaves it unread if it was unread. With include_thread, also the earlier messages of the conversation (same subject and people, inbox and Sent), oldest first.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "A message id from search_messages." },
        include_thread: { type: "boolean", default: false },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: READ,
  },
  {
    name: "download_attachment",
    title: "Download an attachment",
    description:
      "One file attached to a message, by its filename as read_message lists it (or its position in that list). Returns the file's name, type and size, and its bytes as base64 in content_base64, to save and open. Text files (CSV, plain text, JSON) also come back readable in text. Files up to 4 MB. Leaves the message unread if it was unread.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "A message id from search_messages." },
        filename: { type: "string", description: "The attachment's filename, as read_message lists it." },
        index: { type: "integer", minimum: 1, description: "Instead of filename: the attachment's position in read_message's list, from 1." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: READ,
  },
  {
    name: "reply_to_message",
    title: "Reply to a message",
    description:
      "Sends a reply in the same conversation, from the mailbox the message came to, to its sender (and, with reply_all, everyone else on it). The original is quoted below the text. Mail from 360 Print Studio mailboxes goes out as Manny Torres and must not carry Jose's real name. Only call this after the owner has approved the exact text and recipients.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The message being answered, from search_messages." },
        text: { type: "string", description: "The reply, plain text, with its sign-off." },
        reply_all: { type: "boolean", default: false },
        cc: { type: "array", items: { type: "string" }, description: "Extra addresses to copy." },
        quote_original: { type: "boolean", default: true },
      },
      required: ["id", "text"],
      additionalProperties: false,
    },
    annotations: SEND,
  },
  {
    name: "send_message",
    title: "Send a new message",
    description:
      "Sends a new email from one of the hub's mailboxes. Mail from 360 Print Studio mailboxes goes out as Manny Torres and must not carry Jose's real name. Only call this after the owner has approved the exact text and recipients.",
    inputSchema: {
      type: "object",
      properties: {
        from_mailbox: { type: "string", enum: mailboxKeys },
        to: { type: "array", items: { type: "string" }, minItems: 1 },
        cc: { type: "array", items: { type: "string" } },
        bcc: { type: "array", items: { type: "string" } },
        subject: { type: "string" },
        text: { type: "string" },
      },
      required: ["from_mailbox", "to", "subject", "text"],
      additionalProperties: false,
    },
    annotations: SEND,
  },
  {
    name: "save_draft",
    title: "Save a draft",
    description:
      "Saves an email as a draft in a mailbox's Drafts folder without sending it, so the owner can open it in the hub, edit it and send it. Nothing is delivered. Drafts in 360 Print Studio mailboxes are signed and sent as Manny Torres and must not carry Jose's real name. To change a draft saved earlier, pass its id as replace_id; the draft gets a new id each time it is saved.",
    inputSchema: {
      type: "object",
      properties: {
        mailbox: { type: "string", enum: mailboxKeys, description: "The mailbox the draft will be sent from." },
        to: { type: "array", items: { type: "string" } },
        cc: { type: "array", items: { type: "string" } },
        bcc: { type: "array", items: { type: "string" } },
        subject: { type: "string" },
        text: { type: "string", description: "The body, plain text, with its sign-off." },
        replace_id: { type: "string", description: "Optional: the id of a draft in this mailbox's Drafts folder to replace." },
      },
      required: ["mailbox", "subject", "text"],
      additionalProperties: false,
    },
    annotations: ORGANIZE,
  },
  {
    name: "list_folders",
    title: "List folders",
    description: "The folders of one mailbox, with path, name, role (inbox, sent, archive, trash, junk, drafts) and message counts.",
    inputSchema: {
      type: "object",
      properties: { mailbox: { type: "string", enum: mailboxKeys } },
      required: ["mailbox"],
      additionalProperties: false,
    },
    annotations: READ,
  },
  {
    name: "create_folder",
    title: "Create a folder",
    description: "Makes a folder in one mailbox, such as one for a supplier's invoices. If a folder with that name exists, returns it. jose@ouner.io can't have folders of its own.",
    inputSchema: {
      type: "object",
      properties: {
        mailbox: { type: "string", enum: mailboxKeys },
        name: { type: "string", minLength: 1, maxLength: 100 },
      },
      required: ["mailbox", "name"],
      additionalProperties: false,
    },
    annotations: ORGANIZE,
  },
  {
    name: "move_messages",
    title: "Move messages to a folder",
    description:
      "Moves messages into a folder of their own mailbox: inbox, archive, or a folder from list_folders or create_folder, by name or path. Moved messages get new ids, so search again before acting on them. Use delete_messages to send mail to Trash. Before moving many at once, tell the owner how many and where.",
    inputSchema: {
      type: "object",
      properties: { ids, to_folder: { type: "string", description: "inbox, archive, or a folder name or path." } },
      required: ["ids", "to_folder"],
      additionalProperties: false,
    },
    annotations: ORGANIZE,
  },
  {
    name: "mark_messages",
    title: "Mark read, unread or flagged",
    description: "Marks messages read or unread, and flags or unflags them.",
    inputSchema: {
      type: "object",
      properties: { ids, read: { type: "boolean" }, flagged: { type: "boolean" } },
      required: ["ids"],
      additionalProperties: false,
    },
    annotations: ORGANIZE,
  },
  {
    name: "delete_messages",
    title: "Delete messages",
    description:
      "Moves messages to their mailbox's Trash, where they can still be restored with move_messages (to_folder inbox). With permanent, deletes messages that are already in Trash for good; that can't be undone. On jose@ouner.io, deleting archives the conversation. Only call this after the owner has approved which messages go.",
    inputSchema: {
      type: "object",
      properties: {
        ids,
        permanent: { type: "boolean", default: false, description: "Only for messages already in Trash. Can't be undone." },
      },
      required: ["ids"],
      additionalProperties: false,
    },
    annotations: DELETE,
  },
];

const ATTACHMENT_MAX = 4 * 1024 * 1024;

const ok = (data: Json): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data });
const err = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

function str(v: unknown, max = 100_000): string | undefined {
  return typeof v === "string" ? v.slice(0, max) : undefined;
}
function list(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((s) => s.trim()).filter(Boolean) : [];
}
function addresses(v: unknown, field: string): Address[] {
  const out = list(v).map((s) => {
    const m = s.match(/^(.*)<([^>]+)>$/);
    return m ? { name: m[1].trim().replace(/^"|"$/g, "") || undefined, address: m[2].trim() } : { address: s };
  });
  const bad = out.find((a) => !EMAIL.test(a.address));
  if (bad) throw new Error(`"${bad.address}" in ${field} isn't an email address.`);
  return out;
}

const show = (a: Address) => (a.name ? `${a.name} <${a.address}>` : a.address);

function summary(s: MessageSummary) {
  return {
    id: s.id,
    mailbox: s.mailbox,
    date: s.date,
    from: show(s.from),
    to: s.to.map(show),
    subject: s.subject,
    unread: s.unread,
    flagged: s.flagged,
    answered: s.answered,
    has_attachments: s.hasAttachments,
    via_alias: s.aliases,
  };
}

/** 360 Print Studio mail is Manny Torres's: refuse text that carries Jose's real name. */
function penNameProblem(mailboxKey: string, text: string): string | null {
  const m = mailboxByKey(mailboxKey);
  if (!m || !usesPenName(m)) return null;
  const real = /villegas/i.test(text) || /^\s*jos[eé](\s+manuel)?\s*[,.]?\s*$/im.test(text);
  return real
    ? `Mail from ${m.address} goes out as ${senderFor(m).name}. Take out Jose's real name and sign as ${senderFor(m).firstName}.`
    : null;
}

// Opening a message's text over IMAP can set \Seen. Put unread back so Jose still sees it as new.
async function unreadState(key: string, folder: string, uid: string): Promise<boolean> {
  const m = mailboxByKey(key);
  if (!m || m.source.kind !== "hostinger") return false;
  const token = process.env[m.source.tokenEnv]!;
  const id = (await mailboxIdsFor(token)).get(m.address)!;
  return (await hostinger.get(token, id, folder, uid)).unseen;
}
async function markUnread(key: string, folder: string, uid: string) {
  const m = mailboxByKey(key);
  if (!m || m.source.kind !== "hostinger") return;
  const token = process.env[m.source.tokenEnv]!;
  const id = (await mailboxIdsFor(token)).get(m.address)!;
  await hostinger.setFlags(token, id, folder, uid, [], ["\\Seen"]);
}

function plain(body: { text?: string; html?: string }): string {
  return (
    body.text ??
    (body.html ?? "")
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

function ref(id: unknown) {
  const r = parseId(String(id ?? ""));
  if (!r || !mailboxByKey(r.mailbox)) throw new Error("That message id isn't valid. Take one from search_messages.");
  return r;
}

/** Message ids grouped by mailbox and folder, so each group is one bulk call. */
function groups(v: unknown): Map<string, { mailbox: string; folder: string; uids: string[] }> {
  const all = list(v);
  if (all.length === 0) throw new Error("Give at least one message id.");
  if (all.length > 500) throw new Error("At most 500 messages at a time.");
  const out = new Map<string, { mailbox: string; folder: string; uids: string[] }>();
  for (const id of all) {
    const r = ref(id);
    const k = `${r.mailbox}\u0000${r.folder}`;
    const g = out.get(k) ?? { mailbox: r.mailbox, folder: r.folder, uids: [] };
    if (!g.uids.includes(r.uid)) g.uids.push(r.uid);
    out.set(k, g);
  }
  return out;
}

type Failed = { id: string; error: string };
function tally(done: number, failed: Failed[], extra: Json = {}): ToolResult {
  const data = { done, failed, ...extra };
  return failed.length && done === 0 ? { ...ok(data), isError: true } : ok(data);
}

export async function callTool(name: string, args: Json): Promise<ToolResult> {
  try {
    switch (name) {
      case "list_mailboxes": {
        const all = await mailboxStatuses();
        return ok({
          mailboxes: all.map(({ key, address, label, unit, connected, unread, error }) => ({
            key,
            address,
            label,
            unit,
            sends_as: senderFor({ unit: unit as BusinessUnit }).name,
            connected,
            unread,
            ...(error ? { error } : {}),
          })),
        });
      }

      case "search_messages": {
        const wanted = (str(args.folder, 200) ?? "inbox").trim() || "inbox";
        const roles = ["inbox", "sent", "archive", "junk", "trash"];
        const folder = (roles.includes(wanted.toLowerCase()) ? wanted.toLowerCase() : "inbox") as FolderRole;
        const since = /^\d{4}-\d{2}-\d{2}$/.test(String(args.since ?? "")) ? String(args.since) : undefined;
        const chosen = list(args.mailboxes).filter((k) => mailboxKeys.includes(k));
        const perPage = Math.min(Math.max(Number(args.per_page) || 25, 1), 50);
        let folderPath: string | undefined;
        let targets = chosen.length ? chosen : undefined;
        if (!roles.includes(wanted.toLowerCase())) {
          // A folder of the mailbox's own (e.g. one made for invoices): search only mailboxes that have it.
          const keys = chosen.length ? chosen : mailboxKeys;
          const found = await Promise.all(keys.map(async (k) => ({ k, f: await findFolder(k, wanted).catch(() => undefined) })));
          const hits = found.filter((x) => x.f);
          if (hits.length === 0) return err(`No mailbox has a folder called "${wanted}". See list_folders.`);
          const paths = new Set(hits.map((x) => x.f!.path));
          if (paths.size > 1) return err(`"${wanted}" has different paths in different mailboxes; search one mailbox at a time.`);
          folderPath = [...paths][0];
          targets = hits.map((x) => x.k);
        }
        const res = await listMessages({
          mailboxes: targets,
          folder,
          folderPath,
          since,
          page: Math.max(Number(args.page) || 1, 1),
          perPage,
          unreadOnly: args.unread_only === true,
          flaggedOnly: args.flagged_only === true,
          search: str(args.query, 200)?.trim() || undefined,
        });
        return ok({ messages: res.items.map(summary), has_more: res.hasMore, errors: res.errors });
      }

      case "read_message": {
        const r = ref(args.id);
        const wasUnread = await unreadState(r.mailbox, r.folder, r.uid);
        try {
          const { detail, body } = await getMessage(r.mailbox, r.folder, r.uid);
          let thread: { from: string; date: string; mine: boolean; text: string }[] | undefined;
          if (args.include_thread === true) {
            thread = (await getThread(r.mailbox, r.folder, r.uid)).slice(0, -1).map((e) => ({ ...e, text: e.text.slice(0, 8000) }));
          }
          return ok({
            message: {
              ...summary(detail),
              cc: detail.cc.map(show),
              attachments: detail.attachments.filter((a) => !a.inline).map((a) => ({ filename: a.filename, type: a.contentType, size: a.size })),
            },
            text: plain(body).slice(0, 50_000),
            ...(thread ? { earlier_in_thread: thread } : {}),
          });
        } finally {
          if (wasUnread) await markUnread(r.mailbox, r.folder, r.uid).catch(() => {});
        }
      }

      case "download_attachment": {
        const r = ref(args.id);
        const wasUnread = await unreadState(r.mailbox, r.folder, r.uid);
        try {
          const { detail } = await getMessage(r.mailbox, r.folder, r.uid);
          const files = detail.attachments.filter((a) => !a.inline);
          const names = files.map((a) => a.filename);
          const wanted = str(args.filename, 500)?.trim();
          const index = Number(args.index);
          let file = wanted
            ? files.find((a) => a.filename === wanted) ?? files.find((a) => a.filename.toLowerCase() === wanted.toLowerCase())
            : Number.isInteger(index) && index >= 1
              ? files[index - 1]
              : files.length === 1
                ? files[0]
                : undefined;
          if (!file && wanted) {
            const dupes = files.filter((a) => a.filename.toLowerCase().includes(wanted.toLowerCase()));
            if (dupes.length === 1) file = dupes[0];
          }
          if (!file) {
            return err(
              files.length === 0
                ? "This message has no attached files."
                : `Say which file: ${names.map((n, i) => `${i + 1}. ${n}`).join("; ")}`,
            );
          }
          if (file.size > ATTACHMENT_MAX) return err(`${file.filename} is ${Math.round(file.size / 1024)} KB, over the 4 MB this tool returns.`);
          const res = await getAttachment(r.mailbox, r.folder, r.uid, file.id);
          if (!res.ok) return err(`The mail server couldn't return ${file.filename} (${res.status}).`);
          const bytes = Buffer.from(await res.arrayBuffer());
          if (bytes.length > ATTACHMENT_MAX) return err(`${file.filename} is ${Math.round(bytes.length / 1024)} KB, over the 4 MB this tool returns.`);
          const type = (file.contentType || res.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
          const readable = /^text\//.test(type) || /json|xml|csv/.test(type) || /\.(csv|txt|tsv|json)$/i.test(file.filename);
          const data: Json = {
            filename: file.filename,
            type,
            size: bytes.length,
            ...(readable ? { text: bytes.toString("utf8").slice(0, 200_000) } : {}),
            content_base64: bytes.toString("base64"),
          };
          // Text only: structured content would carry the file a second time.
          return { content: [{ type: "text", text: JSON.stringify(data) }] };
        } finally {
          if (wasUnread) await markUnread(r.mailbox, r.folder, r.uid).catch(() => {});
        }
      }

      case "reply_to_message": {
        const r = ref(args.id);
        const text = str(args.text)?.trim();
        if (!text) return err("The reply is empty.");
        const problem = penNameProblem(r.mailbox, text);
        if (problem) return err(problem);
        const m = mailboxByKey(r.mailbox)!;
        if (!isConfigured(m)) return err(`${m.address} isn't connected to the hub yet.`);
        const wasUnread = await unreadState(r.mailbox, r.folder, r.uid);
        const { detail, body } = await getMessage(r.mailbox, r.folder, r.uid);
        const own = new Set(MAILBOXES.map((x) => x.address));
        const notMe = (a: Address) => !own.has(a.address.toLowerCase());
        const to = [detail.from].filter(notMe);
        if (to.length === 0) return err("This message is from one of your own mailboxes. Use send_message to write to someone.");
        const cc = [
          ...(args.reply_all === true ? [...detail.to, ...detail.cc].filter(notMe) : []),
          ...addresses(args.cc, "cc"),
        ].filter((a, i, all) => all.findIndex((b) => b.address.toLowerCase() === a.address.toLowerCase()) === i && a.address.toLowerCase() !== to[0].address.toLowerCase());
        const quoted =
          args.quote_original === false
            ? ""
            : `\n\nOn ${detail.date}, ${show(detail.from)} wrote:\n${freshText(body).split("\n").slice(0, 200).map((l) => `> ${l}`).join("\n")}`;
        const subject = /^re:/i.test(detail.subject) ? detail.subject : `Re: ${detail.subject}`;
        await sendMessage(
          { mailbox: r.mailbox, to, cc, bcc: [], subject, text: text + quoted, attachments: [], replyTo: { folder: r.folder, uid: r.uid } },
          `mcp-reply/${crypto.randomUUID()}`,
        );
        // Sending can mark the original as answered; it stays unread if it was.
        if (wasUnread) await markUnread(r.mailbox, r.folder, r.uid).catch(() => {});
        return ok({ sent: true, from: m.address, as: senderFor(m).name, to: to.map(show), cc: cc.map(show), subject });
      }

      case "send_message": {
        const key = String(args.from_mailbox ?? "");
        const m = mailboxByKey(key);
        if (!m) return err("Pick from_mailbox from list_mailboxes.");
        if (!isConfigured(m)) return err(`${m.address} isn't connected to the hub yet.`);
        const to = addresses(args.to, "to");
        const cc = addresses(args.cc, "cc");
        const bcc = addresses(args.bcc, "bcc");
        if (to.length === 0) return err("Add at least one recipient.");
        const subject = (str(args.subject, 500) ?? "").trim();
        const text = str(args.text)?.trim() ?? "";
        if (!text) return err("The message is empty.");
        const problem = penNameProblem(key, `${subject}\n${text}`);
        if (problem) return err(problem);
        await sendMessage({ mailbox: key, to, cc, bcc, subject, text, attachments: [] }, `mcp-send/${crypto.randomUUID()}`);
        return ok({ sent: true, from: m.address, as: senderFor(m).name, to: to.map(show), cc: cc.map(show), bcc: bcc.map(show), subject });
      }

      case "save_draft": {
        const key = String(args.mailbox ?? "");
        const m = mailboxByKey(key);
        if (!m) return err("Pick mailbox from list_mailboxes.");
        if (!isConfigured(m)) return err(`${m.address} isn't connected to the hub yet.`);
        if (m.source.kind === "ouner") return err(`${m.address} can't keep drafts yet.`);
        const to = addresses(args.to, "to");
        const cc = addresses(args.cc, "cc");
        const bcc = addresses(args.bcc, "bcc");
        const subject = (str(args.subject, 500) ?? "").trim();
        const text = str(args.text)?.trim() ?? "";
        if (!text && !subject) return err("The draft is empty.");
        const problem = penNameProblem(key, `${subject}\n${text}`);
        if (problem) return err(problem);
        let replace: { folder: string; uid: string } | undefined;
        if (args.replace_id !== undefined) {
          const ref = parseId(String(args.replace_id));
          if (!ref || ref.mailbox !== key) return err("replace_id must be a draft id from this mailbox.");
          replace = { folder: ref.folder, uid: ref.uid };
        }
        const saved = await saveDraft({ mailbox: key, to, cc, bcc, subject, text, replace });
        return ok({ saved: true, sent: false, id: saved.id, mailbox: m.address, folder: saved.folder, to: to.map(show), cc: cc.map(show), bcc: bcc.map(show), subject });
      }

      case "list_folders": {
        const key = String(args.mailbox ?? "");
        const m = mailboxByKey(key);
        if (!m) return err("Pick mailbox from list_mailboxes.");
        const folders = await listFolders(key);
        return ok({
          mailbox: key,
          address: m.address,
          folders: folders.map((f) => ({ path: f.path, name: f.name, role: f.role ?? null, total: f.total, unread: f.unread })),
        });
      }

      case "create_folder": {
        const key = String(args.mailbox ?? "");
        const m = mailboxByKey(key);
        if (!m) return err("Pick mailbox from list_mailboxes.");
        const { folder, created } = await createFolder(key, String(args.name ?? ""));
        return ok({ mailbox: key, created, folder: { path: folder.path, name: folder.name } });
      }

      case "move_messages": {
        const to = (str(args.to_folder, 200) ?? "").trim();
        if (!to) return err("Say which folder to move to.");
        if (to.toLowerCase() === "trash") return err("Use delete_messages to move mail to Trash.");
        let done = 0;
        const failed: Failed[] = [];
        const moved: { mailbox: string; to: string; count: number }[] = [];
        for (const g of groups(args.ids).values()) {
          const target = await findFolder(g.mailbox, to);
          if (!target) {
            for (const uid of g.uids) failed.push({ id: `${g.mailbox}:${encodeURIComponent(g.folder)}:${uid}`, error: `${mailboxByKey(g.mailbox)!.address} has no folder "${to}".` });
            continue;
          }
          if (target.role === "trash") return err("Use delete_messages to move mail to Trash.");
          const bad = await moveToFolder(g.mailbox, g.folder, g.uids, target);
          for (const b of bad) failed.push({ id: `${g.mailbox}:${encodeURIComponent(g.folder)}:${b.uid}`, error: b.error });
          done += g.uids.length - bad.length;
          moved.push({ mailbox: g.mailbox, to: target.name, count: g.uids.length - bad.length });
        }
        return tally(done, failed, { moved, note: "Moved messages have new ids; search again to act on them." });
      }

      case "mark_messages": {
        const change: { seen?: boolean; flagged?: boolean } = {};
        if (typeof args.read === "boolean") change.seen = args.read;
        if (typeof args.flagged === "boolean") change.flagged = args.flagged;
        if (Object.keys(change).length === 0) return err("Say read, flagged or both.");
        let done = 0;
        const failed: Failed[] = [];
        for (const g of groups(args.ids).values()) {
          const bad = await actOnMany(g.mailbox, g.folder, g.uids, change);
          for (const b of bad) failed.push({ id: `${g.mailbox}:${encodeURIComponent(g.folder)}:${b.uid}`, error: b.error });
          done += g.uids.length - bad.length;
        }
        return tally(done, failed);
      }

      case "delete_messages": {
        const permanent = args.permanent === true;
        let done = 0;
        const failed: Failed[] = [];
        for (const g of groups(args.ids).values()) {
          const bad = permanent
            ? await deleteFromTrash(g.mailbox, g.folder, g.uids)
            : await actOnMany(g.mailbox, g.folder, g.uids, { move: "trash" });
          for (const b of bad) failed.push({ id: `${g.mailbox}:${encodeURIComponent(g.folder)}:${b.uid}`, error: b.error });
          done += g.uids.length - bad.length;
        }
        return tally(done, failed, {
          result: permanent ? "Deleted for good." : "Moved to Trash; it can be restored with move_messages to inbox.",
        });
      }

      default:
        return err(`Unknown tool: ${name}`);
    }
  } catch (e) {
    return err((e as Error).message || "Something went wrong");
  }
}
