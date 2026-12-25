"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MessageBody, MessageDetail } from "@/lib/types";
import {
  ArchiveIcon,
  BackIcon,
  ClipIcon,
  DownloadIcon,
  FlagIcon,
  ForwardIcon,
  InboxIcon,
  PencilIcon,
  MailDotIcon,
  ReplyAllIcon,
  ReplyIcon,
  TrashIcon,
} from "./icons";
import { aliasLabel, api, bytes, fullAddr, longDate, type MailboxLite, who } from "./ui";

type Props = {
  id: string;
  mailbox?: MailboxLite;
  onBack: () => void;
  onChanged: (id: string, change: { unread?: boolean; flagged?: boolean; removed?: boolean }) => void;
  onCompose: (kind: "reply" | "replyAll" | "forward" | "draft", detail: MessageDetail, bodyText: string, bodyHtml?: string) => void;
  act: (url: string, body: unknown) => Promise<void>;
  /** The message sits in Junk: offer to move it back to the inbox. */
  inJunk?: boolean;
  /** The message sits in Drafts: offer to edit and send it. */
  inDrafts?: boolean;
};

// Mail HTML runs in a sandboxed frame with scripts, forms and plugins off and a
// strict content policy. Remote pictures stay off until Jose taps "Show pictures",
// because they let senders see when and where mail is opened.
function frameDoc(html: string, allowRemote: boolean): string {
  const img = allowRemote ? "data: https:" : "data:";
  const csp = `default-src 'none'; img-src ${img}; style-src 'unsafe-inline'${allowRemote ? " https:" : ""}; font-src data:${allowRemote ? " https:" : ""}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{max-width:100%;overflow-x:hidden}body{margin:0;padding:16px;overflow-wrap:anywhere;font:15px/1.5 -apple-system,system-ui,sans-serif;color:#050505;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%!important}td,th{overflow-wrap:anywhere}*{max-width:100%}pre{white-space:pre-wrap}</style></head><body>${html}</body></html>`;
}

function textToHtml(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const linked = esc.replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`);
  return `<pre style="font:inherit;margin:0">${linked}</pre>`;
}

// Some mail carries an HTML part with nothing visible in it next to the real plain text
// (seen on plain-text mail in Sent). Showing that empty HTML left the
// message blank, so HTML is used only when it shows something.
function showsSomething(html: string | undefined): html is string {
  if (!html) return false;
  if (/<(img|table|hr|svg)\b/i.test(html)) return true;
  const text = html
    .replace(/<(style|script|head|title)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ");
  return /\S/.test(text);
}

export function MessageView({ id, mailbox, onBack, onChanged, onCompose, act, inJunk, inDrafts }: Props) {
  const [data, setData] = useState<{ detail: MessageDetail; body: MessageBody } | null>(null);
  const [error, setError] = useState("");
  const [remote, setRemote] = useState(false);
  const [height, setHeight] = useState(400);
  const frameObserver = useRef<ResizeObserver | null>(null);
  useEffect(() => () => frameObserver.current?.disconnect(), []);

  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setRemote(false);
    api<{ detail: MessageDetail; body: MessageBody }>(`/api/mail/message?id=${encodeURIComponent(id)}`)
      .then((d) => {
        if (!live) return;
        setData(d);
        onChanged(id, { unread: false });
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const hasRemote = useMemo(() => /\b(src|background)=["']?https?:/i.test(data?.body.html ?? ""), [data]);
  const doc = useMemo(() => {
    if (!data) return "";
    const html = showsSomething(data.body.html) ? data.body.html : textToHtml(data.body.text ?? "");
    return frameDoc(html, remote);
  }, [data, remote]);

  if (error) return <div className="p-6 text-sm text-brand">{error}</div>;
  if (!data) return <div className="p-6 text-sm text-neutral-500">Opening…</div>;
  const d = data.detail;
  const plain = data.body.text?.trim() ? data.body.text : (data.body.html ?? "").replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replace(/\s+/g, " ");
  // A draft keeps its line breaks when it opens in the editor, also when it only has an HTML part.
  const draftText = data.body.text?.trim()
    ? data.body.text
    : (data.body.html ?? "")
        .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
  const files = d.attachments.filter((a) => !a.inline || !a.contentId);

  // 44px tap targets with 24px icons drawn at their own size, so they stay sharp on the iPhone.
  const btn = "flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm text-ink hover:bg-black/5";
  return (
    <div className="flex h-full w-full min-w-0 flex-col bg-white">
      <div className="flex items-center gap-0.5 border-b border-line px-1 py-1">
        <button onClick={onBack} className={`${btn} md:hidden`} aria-label="Back">
          <BackIcon />
        </button>
        {inDrafts && (
          <button className="btn-primary mx-1 flex h-10 items-center gap-1.5 text-sm" onClick={() => onCompose("draft", d, draftText, data.body.html)} title="Edit and send this draft">
            <PencilIcon /> <span>Edit &amp; send</span>
          </button>
        )}
        <button className={btn} onClick={() => onCompose("reply", d, plain)} title="Reply">
          <ReplyIcon /> <span className="hidden sm:inline">Reply</span>
        </button>
        <button className={btn} onClick={() => onCompose("replyAll", d, plain)} title="Reply all">
          <ReplyAllIcon /> <span className="hidden lg:inline">Reply all</span>
        </button>
        <button className={btn} onClick={() => onCompose("forward", d, plain)} title="Forward">
          <ForwardIcon /> <span className="hidden lg:inline">Forward</span>
        </button>
        <div className="flex-1" />
        <button
          className={`${btn} ${d.flagged ? "text-brand" : ""}`}
          title={d.flagged ? "Remove flag" : "Flag"}
          onClick={async () => {
            await act("/api/mail/flags", { id, flagged: !d.flagged });
            setData({ ...data, detail: { ...d, flagged: !d.flagged } });
            onChanged(id, { flagged: !d.flagged });
          }}
        >
          <FlagIcon filled={d.flagged} />
        </button>
        <button
          className={btn}
          title="Mark unread"
          onClick={async () => {
            await act("/api/mail/flags", { id, seen: false });
            onChanged(id, { unread: true });
            onBack();
          }}
        >
          <MailDotIcon />
        </button>
        {inJunk && (
          <button
            className={btn}
            title="Not junk: move to Inbox"
            onClick={async () => {
              await act("/api/mail/move", { id, to: "inbox" });
              onChanged(id, { removed: true });
            }}
          >
            <InboxIcon /> <span className="hidden sm:inline">Not junk</span>
          </button>
        )}
        <button
          className={btn}
          title="Archive"
          onClick={async () => {
            await act("/api/mail/move", { id, to: "archive" });
            onChanged(id, { removed: true });
          }}
        >
          <ArchiveIcon />
        </button>
        <button
          className={btn}
          title="Move to trash"
          onClick={async () => {
            await act("/api/mail/move", { id, to: "trash" });
            onChanged(id, { removed: true });
          }}
        >
          <TrashIcon />
        </button>
      </div>

      <div className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="px-5 pt-5">
          <h1 className="font-serif text-2xl leading-tight [overflow-wrap:anywhere]">{d.subject}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            {mailbox && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-paper px-2 py-0.5 text-xs">
                <span className="h-2 w-2 rounded-full" style={{ background: mailbox.color }} />
                {mailbox.address}
              </span>
            )}
            {d.aliases.map((a) => (
              <span key={a} className="rounded-full bg-sage/15 px-2 py-0.5 text-xs font-medium text-sage" title={`Sent to the alias ${a}`}>
                via {aliasLabel(a)}
              </span>
            ))}
          </div>
          <div className="mt-3 text-sm [overflow-wrap:anywhere]">
            <div>
              <span className="font-medium">{who(d.from)}</span>{" "}
              <span className="text-neutral-500">&lt;{d.from.address}&gt;</span>
            </div>
            <div className="text-neutral-500">To: {d.to.map(fullAddr).join(", ")}</div>
            {d.cc.length > 0 && <div className="text-neutral-500">Cc: {d.cc.map(fullAddr).join(", ")}</div>}
            <div className="text-neutral-500">{longDate(d.date)}</div>
          </div>

          {files.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-2">
              {files.map((a) => (
                <li key={a.id}>
                  <a
                    href={`/api/mail/attachment?id=${encodeURIComponent(id)}&att=${encodeURIComponent(a.id)}&name=${encodeURIComponent(a.filename)}`}
                    className="flex items-center gap-2 rounded-md border border-line px-3 py-2 text-sm hover:border-brand"
                  >
                    <ClipIcon className="h-4 w-4" />
                    <span className="max-w-[14rem] truncate">{a.filename}</span>
                    <span className="text-xs text-neutral-500">{bytes(a.size)}</span>
                    <DownloadIcon className="h-4 w-4 text-neutral-500" />
                  </a>
                </li>
              ))}
            </ul>
          )}

          {hasRemote && !remote && (
            <button onClick={() => setRemote(true)} className="mt-4 rounded-md bg-paper px-3 py-1.5 text-xs hover:bg-oak/50">
              Pictures from the web are hidden. Show pictures
            </button>
          )}
        </div>
        <iframe
          title="Message"
          // No allow-scripts: same-origin only lets the hub measure the frame; the mail itself can run nothing.
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          srcDoc={doc}
          className="mt-2 block w-px min-w-full max-w-full border-0"
          style={{ height }}
          onLoad={(e) => {
            // The mail can't run scripts, so the hub reads the frame's height itself, and
            // keeps reading it as pictures arrive, so the mail is never cut off or left
            // with a big gap under it.
            frameObserver.current?.disconnect();
            try {
              const d = (e.target as HTMLIFrameElement).contentDocument;
              const measure = () => {
                const h = Math.max(d?.body?.scrollHeight ?? 0, d?.documentElement?.scrollHeight ?? 0);
                if (h) setHeight(h + 16);
              };
              measure();
              if (d?.body && typeof ResizeObserver !== "undefined") {
                frameObserver.current = new ResizeObserver(measure);
                frameObserver.current.observe(d.body);
              }
              d?.querySelectorAll("img").forEach((img) => img.addEventListener("load", measure, { once: true }));
            } catch {
              setHeight(1200);
            }
          }}
        />
      </div>
    </div>
  );
}
