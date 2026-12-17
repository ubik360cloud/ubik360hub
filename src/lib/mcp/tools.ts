import "server-only";
import { MAILBOXES, isConfigured, mailboxByKey, senderFor, usesPenName, type BusinessUnit } from "../config";
import { hostinger, mailboxIdsFor } from "../hostinger";
import { freshText, getMessage, getThread, listMessages, mailboxStatuses, sendMessage } from "../mail";
import type { Address, FolderRole, MessageSummary } from "../types";
import { parseId } from "../types";

// The tools Claude gets through the connector. Reading never marks mail as read.
// Sending is limited to replying and new mail from the hub's own mailboxes: no delete,
// move, archive or flag tools. Claude asks Jose before each send; the hub only carries it out.

type Json = Record<string, unknown>;
export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean; structuredContent?: Json };

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const mailboxKeys = MAILBOXES.map((m) => m.key);

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const SEND = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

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
        folder: { type: "string", enum: ["inbox", "sent", "archive", "junk"], default: "inbox" },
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
];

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
        const folder = (["inbox", "sent", "archive", "junk"].includes(String(args.folder)) ? args.folder : "inbox") as FolderRole;
        const since = /^\d{4}-\d{2}-\d{2}$/.test(String(args.since ?? "")) ? String(args.since) : undefined;
        const chosen = list(args.mailboxes).filter((k) => mailboxKeys.includes(k));
        const perPage = Math.min(Math.max(Number(args.per_page) || 25, 1), 50);
        const res = await listMessages({
          mailboxes: chosen.length ? chosen : undefined,
          folder,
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

      default:
        return err(`Unknown tool: ${name}`);
    }
  } catch (e) {
    return err((e as Error).message || "Something went wrong");
  }
}
