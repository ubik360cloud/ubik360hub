"use client";

import { useEffect, useRef, useState } from "react";

type Source = { origins: string[]; mailboxes: { key: string; address: string }[] };
type Draft = {
  mailbox: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; contentType: string; content: string }[];
};
type State =
  | { kind: "waiting" }
  | { kind: "no-opener" }
  | { kind: "saving"; draft: Draft; address: string }
  | { kind: "saved"; draft: Draft; address: string }
  | { kind: "error"; message: string };

export function DraftReceiver({ sources }: { sources: Source[] }) {
  const [state, setState] = useState<State>({ kind: "waiting" });
  const handled = useRef(new Set<string>());

  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) {
      setState({ kind: "no-opener" });
      return;
    }

    async function onMessage(e: MessageEvent) {
      const source = sources.find((s) => s.origins.includes(e.origin));
      if (!source || e.source !== opener) return;
      const data = e.data as { type?: string; id?: string; draft?: Draft } | null;
      if (!data || data.type !== "hub-draft" || typeof data.id !== "string" || !data.draft) return;
      if (handled.current.has(data.id)) return;
      handled.current.add(data.id);
      const reply = (msg: Record<string, unknown>) => opener?.postMessage({ ...msg, id: data.id }, e.origin);

      const draft = data.draft;
      const box = source.mailboxes.find((m) => m.key === draft.mailbox);
      if (!box) {
        const message = "That site can't save drafts in this mailbox.";
        setState({ kind: "error", message });
        reply({ type: "hub-draft-error", error: message });
        return;
      }
      setState({ kind: "saving", draft, address: box.address });
      try {
        const res = await fetch("/api/mail/draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(draft),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || `The hub answered ${res.status}`);
        setState({ kind: "saved", draft, address: box.address });
        reply({ type: "hub-draft-saved", mailbox: box.address });
      } catch (err) {
        const message = (err as Error).message;
        setState({ kind: "error", message });
        reply({ type: "hub-draft-error", error: message });
      }
    }

    window.addEventListener("message", onMessage);
    // Tell the admin page we're ready. Its origin isn't known yet, so ask each allowed one.
    for (const s of sources) for (const o of s.origins) opener.postMessage({ type: "hub-draft-ready" }, o);
    return () => window.removeEventListener("message", onMessage);
  }, [sources]);

  return (
    <main className="safe-top flex min-h-full items-center justify-center bg-paper px-6">
      <div className="w-full max-w-md rounded-xl bg-white p-8 shadow-sm ring-1 ring-line">
        <h1 className="font-serif text-2xl leading-none">Save draft</h1>
        {state.kind === "waiting" && <p className="mt-4 text-sm text-neutral-600">Waiting for the email from the admin page…</p>}
        {state.kind === "no-opener" && (
          <p className="mt-4 text-sm text-neutral-600">
            Open this page with the &ldquo;Save draft with PDF&rdquo; button in the 360 Print Studio admin.
          </p>
        )}
        {(state.kind === "saving" || state.kind === "saved") && (
          <div className="mt-4 space-y-2 text-sm text-neutral-700">
            <p>
              {state.kind === "saving" ? "Saving in " : "Saved, unsent, in "}
              <strong>{state.address}</strong> Drafts.
            </p>
            <p>
              To: {state.draft.to.join(", ")}
              <br />
              Subject: {state.draft.subject}
              {state.draft.attachments?.length ? (
                <>
                  <br />
                  Attached: {state.draft.attachments.map((a) => a.filename).join(", ")}
                </>
              ) : null}
            </p>
            {state.kind === "saved" && <p className="text-neutral-500">Nothing was sent. Review it in your mail app and send it from there. You can close this tab.</p>}
          </div>
        )}
        {state.kind === "error" && <p className="mt-4 text-sm text-brand">Couldn&apos;t save the draft: {state.message}</p>}
      </div>
    </main>
  );
}
