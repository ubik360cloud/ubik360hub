"use client";
import { type ClipboardEvent, useMemo, useRef, useState } from "react";
import { cleanHtml, looksLikeHtmlSource, quoteToHtml, textToHtml } from "@/lib/html";
import type { Address, MessageDetail } from "@/lib/types";
import { ClipIcon, CloseIcon, SparkIcon } from "./icons";
import { bytes, fullAddr, longDate, type MailboxState, postJson, who } from "./ui";

export type ComposeInit =
  | { kind: "new"; mailbox?: string }
  | { kind: "reply" | "replyAll" | "forward"; detail: MessageDetail; bodyText: string }
  /** Opens a saved draft from the Drafts folder to edit, save again or send. */
  | { kind: "draft"; detail: MessageDetail; bodyText: string; bodyHtml?: string };

const MAX_TOTAL = 4 * 1024 * 1024;

function quote(d: MessageDetail, text: string) {
  const lines = text.trim().split("\n").slice(0, 400).map((l) => `> ${l}`);
  return `\n\nOn ${longDate(d.date)}, ${fullAddr(d.from)} wrote:\n${lines.join("\n")}`;
}

function forwardBlock(d: MessageDetail, text: string) {
  return `\n\n---------- Forwarded message ----------\nFrom: ${fullAddr(d.from)}\nDate: ${longDate(d.date)}\nSubject: ${d.subject}\nTo: ${d.to.map(fullAddr).join(", ")}\n\n${text.trim()}`;
}

function prefix(p: "Re" | "Fwd", s: string) {
  return new RegExp(`^${p}:`, "i").test(s) ? s : `${p}: ${s}`;
}

export function Composer({
  init,
  mailboxes,
  onClose,
  onSent,
  onSaved,
}: {
  init: ComposeInit;
  mailboxes: MailboxState[];
  onClose: () => void;
  onSent: () => void;
  /** Called after a draft is saved to the mailbox's Drafts folder. */
  onSaved?: (draftId: string) => void;
}) {
  const sendable = mailboxes.filter((m) => m.connected !== false);
  const start = useMemo(() => {
    if (init.kind === "new") {
      return { mailbox: init.mailbox ?? sendable[0]?.key ?? "", to: "", cc: "", bcc: "", subject: "", text: "" };
    }
    const d = init.detail;
    const list = (a: Address[]) => a.map((x) => x.address).join(", ");
    if (init.kind === "draft") {
      return { mailbox: d.mailbox, to: list(d.to), cc: list(d.cc), bcc: list(d.bcc), subject: d.subject, text: init.bodyText };
    }
    const own = new Set(mailboxes.map((m) => m.address));
    const notMe = (a: Address) => !own.has(a.address.toLowerCase());
    if (init.kind === "forward") {
      return { mailbox: d.mailbox, to: "", cc: "", bcc: "", subject: prefix("Fwd", d.subject), text: forwardBlock(d, init.bodyText) };
    }
    const cc = init.kind === "replyAll" ? [...d.to, ...d.cc].filter(notMe).map((a) => a.address).join(", ") : "";
    return { mailbox: d.mailbox, to: d.from.address, cc, bcc: "", subject: prefix("Re", d.subject), text: quote(d, init.bodyText) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [mailbox, setMailbox] = useState(start.mailbox);
  const [to, setTo] = useState(start.to);
  const [cc, setCc] = useState(start.cc);
  const [bcc, setBcc] = useState(start.bcc);
  const [showCc, setShowCc] = useState(Boolean(start.cc || start.bcc));
  const [subject, setSubject] = useState(start.subject);
  const [text, setText] = useState(start.text);
  const [files, setFiles] = useState<File[]>([]);
  // The formatted (HTML) version of the message, when Jose pastes formatted content or writes HTML.
  // null means a plain-text email.
  // A draft saved with a formatted body (like an invoice email) opens with that body.
  const [html, setHtml] = useState<string | null>(init.kind === "draft" && init.bodyHtml?.trim() ? init.bodyHtml : null);
  // Files already on the draft: kept unless removed here, and read back from the mailbox when it is saved or sent.
  const [draftFiles, setDraftFiles] = useState(
    init.kind === "draft" ? init.detail.attachments.filter((a) => !(a.inline && a.contentId)) : [],
  );
  const [htmlSource, setHtmlSource] = useState(false);
  const [htmlOffer, setHtmlOffer] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  // The saved draft this composer edits. Saving gives the draft a new id, so it is kept here.
  const [draftId, setDraftId] = useState(init.kind === "draft" ? init.detail.id : "");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [ai, setAi] = useState({
    open: false,
    instruction: "",
    tone: "friendly" as "friendly" | "formal" | "short",
    busy: false,
    /** How many messages of the conversation the last draft was written from. */
    read: 0,
  });
  const nonce = useRef(crypto.randomUUID());
  const fileInput = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const total = files.reduce((n, f) => n + f.size, 0) + draftFiles.reduce((n, f) => n + f.size, 0);
  const isReply = init.kind === "reply" || init.kind === "replyAll";
  const lockedMailbox = init.kind !== "new";
  const canSaveDraft = init.kind === "new" || init.kind === "draft";

  async function saveDraft() {
    setSaving(true);
    setError("");
    try {
      const res = await postJson<{ id: string }>("/api/mail/draft", {
        mailbox,
        to,
        cc,
        bcc,
        subject,
        text,
        html: finalHtml() ?? undefined,
        draftId,
        keepDraftFiles: draftFiles.map((f) => f.filename),
      });
      setDraftId(res.id);
      setSavedAt(new Date());
      onSaved?.(res.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /** What was typed above the quoted reply or forward, and the quote itself. */
  function splitQuote(t: string) {
    const own = t.split(/\n\nOn .+ wrote:\n|\n\n---------- Forwarded message/)[0];
    return { own, quoted: t.slice(own.length) };
  }

  /** The HTML body to send: the formatted part, then the quoted history, if any. */
  function finalHtml(): string | null {
    if (html === null || !html.trim()) return null;
    return cleanHtml(html) + quoteToHtml(splitQuote(text).quoted);
  }

  function plainFromHtml(h: string): string {
    const doc = new DOMParser().parseFromString(h, "text/html");
    doc.querySelectorAll("style,script,head").forEach((n) => n.remove());
    doc.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
    doc.querySelectorAll("p,div,tr,h1,h2,h3,h4,li,table").forEach((n) => n.append("\n"));
    doc.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href") ?? "";
      if (/^https?:/i.test(href) && !a.textContent?.includes(href)) a.append(` (${href})`);
    });
    return (doc.body.textContent ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  /** Keeps the formatting of pasted rich content (e.g. the admin tool's invoice email). */
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const rich = e.clipboardData.getData("text/html");
    const plain = e.clipboardData.getData("text/plain");
    if (rich && /<(table|div|p|span|a|b|strong|img|td|h\d)\b/i.test(rich)) {
      e.preventDefault();
      const cleaned = cleanHtml(rich);
      const { own, quoted } = splitQuote(text);
      setHtml((prev) => (prev ? prev + cleaned : own.trim() ? textToHtml(own) + cleaned : cleaned));
      setText(`${own.trim() ? own.trim() + "\n\n" : ""}${plain || plainFromHtml(cleaned)}${quoted}`);
      setHtmlSource(false);
      return;
    }
    if (plain && looksLikeHtmlSource(plain)) setHtmlOffer(true);
  }

  function applyTextAsHtml() {
    const { own, quoted } = splitQuote(text);
    const cleaned = cleanHtml(own);
    setHtml(cleaned);
    setText(plainFromHtml(cleaned) + quoted);
    setHtmlOffer(false);
    setHtmlSource(false);
  }

  function startHtml() {
    setHtml(textToHtml(splitQuote(text).own));
    setHtmlSource(true);
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    setFiles((prev) => [...prev, ...Array.from(list)]);
  }

  async function writeWithAi(opts?: { suggest?: boolean }) {
    setAi((a) => ({ ...a, busy: true }));
    setError("");
    try {
      // Only what Jose typed above the quoted part counts as his draft.
      const own = text.split(/\n\nOn .+ wrote:\n|\n\n---------- Forwarded message/)[0];
      const rest = text.slice(own.length);
      const res = await postJson<{ text: string; threadSize: number }>("/api/ai/write", {
        instruction: opts?.suggest ? "" : ai.instruction,
        draft: opts?.suggest ? "" : own,
        mailbox,
        replyTo: isReply ? (init as { detail: MessageDetail }).detail.id : undefined,
        forwardOf: init.kind === "forward" ? init.detail.id : undefined,
        tone: ai.tone,
      });
      setText(res.text + rest);
      setAi((a) => ({ ...a, busy: false, open: false, read: res.threadSize }));
      textRef.current?.focus();
    } catch (e) {
      setError((e as Error).message);
      setAi((a) => ({ ...a, busy: false }));
    }
  }

  async function send() {
    if (total > MAX_TOTAL) return setError("Files over 4 MB in total can't be sent from here yet.");
    setSending(true);
    setError("");
    const form = new FormData();
    form.set("mailbox", mailbox);
    form.set("to", to);
    form.set("cc", cc);
    form.set("bcc", bcc);
    form.set("subject", subject);
    form.set("text", text);
    const h = finalHtml();
    if (h) form.set("html", h);
    form.set("nonce", nonce.current);
    if (isReply) form.set("replyTo", (init as { detail: MessageDetail }).detail.id);
    if (init.kind === "forward") form.set("forwardOf", init.detail.id);
    if (draftId) form.set("draftId", draftId);
    for (const f of draftFiles) form.append("keepDraftFile", f.filename);
    for (const f of files) form.append("files", f);
    try {
      const res = await fetch("/api/mail/send", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "It wasn't sent. Try again.");
      onSent();
    } catch (e) {
      setError((e as Error).message);
      setSending(false);
    }
  }

  const field = "w-full bg-transparent px-1 py-2 text-sm outline-none";
  const from = mailboxes.find((m) => m.key === mailbox);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/30 md:items-center md:p-6">
      <div className="safe-top safe-bottom flex h-full w-full flex-col bg-white md:h-[85vh] md:max-w-3xl md:rounded-xl md:shadow-xl">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2">
          <button onClick={onClose} className="rounded-md p-1.5 hover:bg-black/5" aria-label="Close">
            <CloseIcon />
          </button>
          <h2 className="font-serif text-lg">
            {init.kind === "new" ? "New message" : init.kind === "draft" ? "Draft" : init.kind === "forward" ? "Forward" : "Reply"}
          </h2>
          <div className="flex-1" />
          {savedAt && !saving && <span className="hidden text-xs text-neutral-500 sm:inline">Saved to Drafts</span>}
          {canSaveDraft && (
            <button onClick={saveDraft} disabled={saving || sending || !mailbox} className="rounded-md px-3 py-1.5 text-sm hover:bg-black/5 disabled:opacity-60">
              {saving ? "Saving…" : "Save draft"}
            </button>
          )}
          <button onClick={send} disabled={sending || !to.trim() || !mailbox} className="btn-primary text-sm">
            {sending ? "Sending…" : "Send"}
          </button>
        </div>

        <div className="divide-y divide-line border-b border-line px-4">
          <label className="flex items-center gap-2">
            <span className="w-12 text-xs text-neutral-500">From</span>
            {lockedMailbox ? (
              <span className="py-2 text-sm">{from?.address}</span>
            ) : (
              <select value={mailbox} onChange={(e) => setMailbox(e.target.value)} className={field}>
                {sendable.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.address}
                  </option>
                ))}
              </select>
            )}
          </label>
          <label className="flex items-center gap-2">
            <span className="w-12 text-xs text-neutral-500">To</span>
            <input value={to} onChange={(e) => setTo(e.target.value)} className={field} inputMode="email" autoComplete="off" />
            {!showCc && (
              <button onClick={() => setShowCc(true)} className="text-xs text-neutral-500 hover:text-ink">
                Cc/Bcc
              </button>
            )}
          </label>
          {showCc && (
            <>
              <label className="flex items-center gap-2">
                <span className="w-12 text-xs text-neutral-500">Cc</span>
                <input value={cc} onChange={(e) => setCc(e.target.value)} className={field} inputMode="email" />
              </label>
              <label className="flex items-center gap-2">
                <span className="w-12 text-xs text-neutral-500">Bcc</span>
                <input value={bcc} onChange={(e) => setBcc(e.target.value)} className={field} inputMode="email" />
              </label>
            </>
          )}
          <label className="flex items-center gap-2">
            <span className="w-12 text-xs text-neutral-500">Subject</span>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} className={field} />
          </label>
        </div>

        <div className="flex items-center gap-2 px-4 py-2">
          {isReply && (
            <button
              onClick={() => writeWithAi({ suggest: true })}
              disabled={ai.busy}
              className="flex min-h-9 items-center gap-1.5 rounded-full bg-brand px-3 py-1 text-sm font-medium text-white disabled:opacity-60"
            >
              <SparkIcon className="h-4 w-4" /> {ai.busy ? "Reading the thread…" : "Suggest a reply"}
            </button>
          )}
          <button
            onClick={() => setAi((a) => ({ ...a, open: !a.open }))}
            className="flex min-h-9 items-center gap-1.5 rounded-full bg-brand/10 px-3 py-1 text-sm font-medium text-brand hover:bg-brand/15"
          >
            <SparkIcon className="h-4 w-4" /> {isReply ? "Guide AI" : "Write with AI"}
          </button>
          <button
            onClick={() => fileInput.current?.click()}
            className="flex items-center gap-1.5 rounded-full px-3 py-1 text-sm hover:bg-black/5"
          >
            <ClipIcon className="h-4 w-4" /> Attach
          </button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => addFiles(e.target.files)} />
          {html === null && (
            <button onClick={startHtml} className="flex items-center gap-1.5 rounded-full px-3 py-1 text-sm hover:bg-black/5">
              &lt;/&gt; HTML
            </button>
          )}
        </div>

        {htmlOffer && html === null && (
          <div className="mx-4 mb-2 flex items-center gap-2 rounded-lg bg-paper px-3 py-2 text-xs">
            <span className="flex-1">That looks like HTML code. Send it as a formatted email?</span>
            <button onClick={applyTextAsHtml} className="btn-primary text-xs">
              Use as HTML
            </button>
            <button onClick={() => setHtmlOffer(false)} className="rounded-md px-2 py-1 hover:bg-black/5">
              Keep as text
            </button>
          </div>
        )}

        {html !== null && (
          <div className="mx-4 mb-2 flex min-h-0 flex-[2] flex-col rounded-lg border border-line">
            <div className="flex items-center gap-1 border-b border-line px-2 py-1 text-xs">
              <span className="font-medium">Formatted email</span>
              <div className="flex-1" />
              <button
                onClick={() => setHtmlSource(false)}
                className={`rounded px-2 py-0.5 ${!htmlSource ? "bg-ink text-white" : "hover:bg-black/5"}`}
              >
                Preview
              </button>
              <button
                onClick={() => setHtmlSource(true)}
                className={`rounded px-2 py-0.5 ${htmlSource ? "bg-ink text-white" : "hover:bg-black/5"}`}
              >
                Edit HTML
              </button>
              <button
                onClick={() => {
                  setHtml(null);
                  setHtmlSource(false);
                }}
                className="rounded px-2 py-0.5 hover:bg-black/5"
              >
                Remove formatting
              </button>
            </div>
            {htmlSource ? (
              <textarea
                value={html}
                onChange={(e) => setHtml(e.target.value)}
                spellCheck={false}
                aria-label="HTML source"
                className="min-h-40 flex-1 resize-none p-3 font-mono text-xs outline-none"
              />
            ) : (
              <iframe
                title="Formatted email preview"
                sandbox=""
                srcDoc={cleanHtml(html)}
                className="min-h-40 w-full flex-1 bg-white"
              />
            )}
            <p className="border-t border-line px-3 py-1 text-[11px] text-neutral-500">
              Mail apps show this version. The text below goes along for apps that can't show formatting
              {isReply || init.kind === "forward" ? ", and the quoted message is added under it" : ""}.
            </p>
          </div>
        )}

        {ai.open && (
          <div className="mx-4 mb-2 rounded-lg bg-paper p-3">
            <textarea
              value={ai.instruction}
              onChange={(e) => setAi((a) => ({ ...a, instruction: e.target.value }))}
              rows={2}
              placeholder={isReply ? "What should the reply say? e.g. thank them, the proofs go out Friday" : "What should the email say?"}
              className="w-full resize-none rounded-md border border-line bg-white p-2 text-sm outline-none focus:border-brand"
            />
            <div className="mt-2 flex items-center gap-2">
              {(["friendly", "formal", "short"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setAi((a) => ({ ...a, tone: t }))}
                  className={`rounded-full px-2.5 py-0.5 text-xs capitalize ${ai.tone === t ? "bg-ink text-white" : "bg-white ring-1 ring-line"}`}
                >
                  {t}
                </button>
              ))}
              <div className="flex-1" />
              <button onClick={() => writeWithAi()} disabled={ai.busy} className="btn-primary text-xs">
                {ai.busy ? "Writing…" : text.trim() && !text.startsWith("\n") ? "Improve draft" : "Write it"}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-neutral-500">Claude Haiku writes a draft here. Nothing is sent until you tap Send.</p>
          </div>
        )}

        {ai.read > 0 && !ai.open && (
          <p className="mx-4 mb-2 text-[11px] text-neutral-500">
            Drafted from {ai.read === 1 ? "the message you're answering" : `${ai.read} messages in this conversation`}
            {from && from.unit === "360 Print Studio" ? ", signed as Manny Torres" : ""}. Edit it before you send.
          </p>
        )}

        {(files.length > 0 || draftFiles.length > 0) && (
          <ul className="mx-4 mb-2 flex flex-wrap gap-2">
            {draftFiles.map((f) => (
              <li key={`draft-${f.id}`} className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-xs">
                <span className="max-w-[12rem] truncate">{f.filename}</span>
                <span className="text-neutral-500">{bytes(f.size)}</span>
                <button onClick={() => setDraftFiles(draftFiles.filter((x) => x.id !== f.id))} aria-label={`Remove ${f.filename}`}>
                  <CloseIcon className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-xs">
                <span className="max-w-[12rem] truncate">{f.name}</span>
                <span className="text-neutral-500">{bytes(f.size)}</span>
                <button onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                  <CloseIcon className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
            {total > MAX_TOTAL && <li className="text-xs text-brand">Over 4 MB in total</li>}
          </ul>
        )}

        <textarea
          ref={textRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
          aria-label={html !== null ? "Plain-text version" : "Message"}
          className={`${html !== null ? "min-h-24 flex-1 text-sm text-neutral-600" : "flex-1 text-[15px]"} resize-none px-5 py-3 leading-relaxed outline-none`}
          placeholder={`Write to ${init.kind === "new" ? "someone" : who(init.detail.from)}…`}
          autoFocus={init.kind === "new"}
        />
        {canSaveDraft && files.length > 0 && (
          <p className="px-5 pb-2 text-xs text-neutral-500">Save draft doesn't keep files you add here yet. They go out when you tap Send.</p>
        )}
        {error && <p className="px-5 pb-3 text-sm text-brand">{error}</p>}
      </div>
    </div>
  );
}
