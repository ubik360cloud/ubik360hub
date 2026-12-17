"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FolderRole, MessageSummary } from "@/lib/types";
import { Composer, type ComposeInit } from "./composer";
import { ArchiveIcon, CloseIcon, FlagIcon, InboxIcon, MailDotIcon, MailOpenIcon, MenuIcon, PencilIcon, TrashIcon } from "./icons";
import { MessageRow } from "./message-row";
import { MessageView } from "./message-view";
import { PushToggle } from "./push-toggle";
import { api, type MailboxLite, type MailboxState, postJson } from "./ui";

type Filter = "all" | "unread" | "flagged";
type Bulk = "trash" | "archive" | "inbox" | "read" | "unread" | "flag" | "unflag";
type View = { mailbox: string | "all"; folder: FolderRole; filter: Filter; q: string };

const FOLDERS: { role: FolderRole; label: string }[] = [
  { role: "inbox", label: "Inbox" },
  { role: "sent", label: "Sent" },
  { role: "archive", label: "Archive" },
  { role: "trash", label: "Trash" },
];

export function MailApp({
  mailboxes: initial,
  startMailbox,
}: {
  mailboxes: MailboxLite[];
  startMailbox: string;
}) {
  const [boxes, setBoxes] = useState<MailboxState[]>(initial);
  const [view, setView] = useState<View>({ mailbox: startMailbox, folder: "inbox", filter: "all", q: "" });
  const [items, setItems] = useState<MessageSummary[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ mailbox: string; error: string }[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [compose, setCompose] = useState<ComposeInit | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState("");
  const [search, setSearch] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const reqId = useRef(0);

  const byKey = useMemo(() => new Map(boxes.map((b) => [b.key, b])), [boxes]);

  const refreshBoxes = useCallback(() => {
    api<{ mailboxes: MailboxState[] }>("/api/mail/mailboxes")
      .then((r) => setBoxes(r.mailboxes))
      .catch(() => {});
  }, []);

  const load = useCallback(
    async (v: View, p: number) => {
      const id = ++reqId.current;
      setLoading(true);
      const qs = new URLSearchParams({ folder: v.folder, page: String(p) });
      if (v.mailbox !== "all") qs.set("mailboxes", v.mailbox);
      if (v.filter === "unread") qs.set("unread", "1");
      if (v.filter === "flagged") qs.set("flagged", "1");
      if (v.q) qs.set("q", v.q);
      try {
        const r = await api<{ items: MessageSummary[]; hasMore: boolean; errors: { mailbox: string; error: string }[] }>(
          `/api/mail/list?${qs}`,
        );
        if (id !== reqId.current) return;
        setItems((prev) => (p === 1 ? r.items : [...prev, ...r.items.filter((i) => !prev.some((x) => x.id === i.id))]));
        setHasMore(r.hasMore);
        setErrors(r.errors);
        setPage(p);
      } catch (e) {
        if (id === reqId.current) setErrors([{ mailbox: "all", error: (e as Error).message }]);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    load(view, 1);
  }, [view, load]);

  useEffect(() => {
    refreshBoxes();
    // Pick up new mail when the app comes back to the front (e.g. reopened on the iPhone).
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        refreshBoxes();
        load(view, 1);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(onVisible, 120_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, [view, load, refreshBoxes]);

  function go(patch: Partial<View>) {
    setView((v) => ({ ...v, ...patch }));
    setOpenId(null);
    setMenuOpen(false);
    stopSelecting();
  }

  function stopSelecting() {
    setSelecting(false);
    setSelected(new Set());
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const BULK_DONE: Record<Bulk, string> = {
    trash: "Moved to Trash",
    archive: "Archived",
    inbox: "Moved to Inbox",
    read: "Marked read",
    unread: "Marked unread",
    flag: "Flagged",
    unflag: "Flag removed",
  };

  // One action on several messages. The list changes right away and is put back
  // for any message the server couldn't change.
  async function bulk(ids: string[], action: Bulk) {
    if (!ids.length) return;
    const before = items;
    const moves = action === "trash" || action === "archive" || action === "inbox";
    setItems((prev) =>
      moves
        ? prev.filter((i) => !ids.includes(i.id))
        : prev.map((i) =>
            ids.includes(i.id)
              ? {
                  ...i,
                  ...(action === "read" && { unread: false }),
                  ...(action === "unread" && { unread: true }),
                  ...(action === "flag" && { flagged: true }),
                  ...(action === "unflag" && { flagged: false }),
                }
              : i,
          ),
    );
    if (moves && openId && ids.includes(openId)) setOpenId(null);
    stopSelecting();
    try {
      const r = await postJson<{ done: string[]; failed: { id: string; error: string }[] }>("/api/mail/bulk", { ids, action });
      if (r.failed.length) {
        const failedIds = new Set(r.failed.map((f) => f.id));
        setItems((prev) => {
          const back = before.filter((i) => failedIds.has(i.id));
          const rest = prev.filter((i) => !failedIds.has(i.id));
          return [...rest, ...back].sort((a, b) => b.date.localeCompare(a.date));
        });
        flash(`${r.done.length} done, ${r.failed.length} couldn't be changed`);
      } else {
        flash(`${BULK_DONE[action]}${ids.length > 1 ? ` (${ids.length})` : ""}`);
      }
    } catch (e) {
      setItems(before);
      flash((e as Error).message);
    }
    refreshBoxes();
  }

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  }

  async function act(url: string, body: unknown) {
    try {
      await postJson(url, body);
    } catch (e) {
      flash((e as Error).message);
      throw e;
    }
  }

  function onChanged(id: string, c: { unread?: boolean; flagged?: boolean; removed?: boolean }) {
    if (c.removed && id === openId) {
      // Like Spark: after archiving or trashing, show the next message.
      const at = items.findIndex((i) => i.id === id);
      const next = at >= 0 ? items[at + 1] ?? items[at - 1] : undefined;
      setOpenId(next && next.id !== id ? next.id : null);
    }
    setItems((prev) =>
      c.removed
        ? prev.filter((i) => i.id !== id)
        : prev.map((i) => (i.id === id ? { ...i, ...(c.unread !== undefined && { unread: c.unread }), ...(c.flagged !== undefined && { flagged: c.flagged }) } : i)),
    );
    if (c.removed) flash("Moved");
    if (c.unread !== undefined) refreshBoxes();
  }

  const totalUnread = boxes.reduce((n, b) => n + (b.unread ?? 0), 0);
  const title =
    view.mailbox === "all" ? "All inboxes" : byKey.get(view.mailbox)?.label ?? "Mail";
  const folderLabel = FOLDERS.find((f) => f.role === view.folder)?.label ?? "";

  const sidebar = (
    <nav className="flex h-full flex-col gap-4 overflow-y-auto bg-paper py-4">
      <div className="flex items-center gap-2 px-4">
        <img src="/icon-192.png" alt="" className="h-8 w-8 rounded-md" />
        <span className="font-serif text-xl">Ubik360Hub</span>
      </div>
      <div className="px-3">
        <button onClick={() => setCompose({ kind: "new", mailbox: view.mailbox === "all" ? undefined : view.mailbox })} className="btn-primary flex w-full items-center justify-center gap-2 text-sm">
          <PencilIcon className="h-4 w-4" /> New message
        </button>
      </div>
      <div className="px-3">
        <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">Mail</p>
        <SideItem active={view.mailbox === "all"} onClick={() => go({ mailbox: "all" })} label="All inboxes" count={totalUnread} />
        {boxes.map((b) => (
          <SideItem
            key={b.key}
            active={view.mailbox === b.key}
            onClick={() => go({ mailbox: b.key })}
            label={b.address}
            sub={b.unit}
            color={b.color}
            count={b.unread}
            muted={b.connected === false}
            hint={b.connected === false ? b.error ?? "Not connected yet" : undefined}
          />
        ))}
      </div>
      <div className="px-3">
        <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">Show</p>
        <SideItem active={view.filter === "all"} onClick={() => go({ filter: "all" })} label="Everything" />
        <SideItem active={view.filter === "unread"} onClick={() => go({ filter: "unread" })} label="Unread" />
        <SideItem active={view.filter === "flagged"} onClick={() => go({ filter: "flagged" })} label="Flagged" />
      </div>
      <div className="px-3">
        <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">Folders</p>
        {FOLDERS.map((f) => (
          <SideItem key={f.role} active={view.folder === f.role} onClick={() => go({ folder: f.role })} label={f.label} />
        ))}
      </div>
      <div className="mt-auto space-y-1">
        <PushToggle />
        <form action="/api/logout" method="post" className="px-3">
          <button className="w-full rounded-md px-2 py-1.5 text-left text-sm text-neutral-500 hover:bg-black/5">Sign out</button>
        </form>
      </div>
    </nav>
  );

  return (
    <div className="flex h-dvh overflow-hidden">
      {/* Sidebar: fixed on desktop, a drawer on the phone. */}
      <aside className="hidden w-64 shrink-0 border-r border-line md:block">{sidebar}</aside>
      {menuOpen && (
        <div className="fixed inset-0 z-30 md:hidden" onClick={() => setMenuOpen(false)}>
          <div className="safe-top h-full w-72 bg-paper shadow-xl" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </div>
        </div>
      )}

      <section className={`safe-top flex min-w-0 flex-1 flex-col bg-white md:max-w-md md:border-r md:border-line ${openId ? "hidden md:flex" : "flex"}`}>
        <header className="border-b border-line px-3 pb-2 pt-3">
          {selecting ? (
            <div className="flex h-11 items-center gap-2">
              <button className="flex h-11 w-11 items-center justify-center rounded-md hover:bg-black/5" onClick={stopSelecting} aria-label="Stop selecting">
                <CloseIcon />
              </button>
              <p className="flex-1 text-sm font-medium">{selected.size ? `${selected.size} selected` : "Select messages"}</p>
              <button
                className="rounded-md px-3 py-2 text-sm text-brand hover:bg-black/5"
                onClick={() => setSelected(selected.size === items.length ? new Set() : new Set(items.map((i) => i.id)))}
              >
                {selected.size === items.length && items.length > 0 ? "Select none" : "Select all"}
              </button>
            </div>
          ) : (
          <div className="flex items-center gap-2">
            <button className="flex h-11 w-11 items-center justify-center rounded-md hover:bg-black/5 md:hidden" onClick={() => setMenuOpen(true)} aria-label="Menu">
              <MenuIcon />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-serif text-xl leading-tight">{title}</h1>
              <p className="text-xs text-neutral-500">
                {folderLabel}
                {view.filter !== "all" && ` · ${view.filter === "unread" ? "Unread" : "Flagged"}`}
              </p>
            </div>
            <button className="rounded-md px-2 py-2 text-sm text-brand hover:bg-black/5" onClick={() => setSelecting(true)}>
              Select
            </button>
            <button
              className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-white md:hidden"
              onClick={() => setCompose({ kind: "new", mailbox: view.mailbox === "all" ? undefined : view.mailbox })}
              aria-label="New message"
            >
              <PencilIcon className="h-5 w-5" />
            </button>
          </div>
          )}
          <form
            className="mt-2"
            onSubmit={(e) => {
              e.preventDefault();
              go({ q: search.trim() });
            }}
          >
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (!e.target.value && view.q) go({ q: "" });
              }}
              type="search"
              placeholder="Search mail"
              className="w-full rounded-md bg-paper px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-brand"
            />
          </form>
        </header>

        {errors.length > 0 && (
          <div className="border-b border-line bg-brand/5 px-3 py-2 text-xs text-brand">
            {errors.map((e) => (
              <p key={e.mailbox}>
                {byKey.get(e.mailbox)?.address ?? "Mail"}: {e.error}
              </p>
            ))}
          </div>
        )}

        <ul className="flex-1 overflow-y-auto">
          {items.map((m) => (
            <MessageRow
              key={m.id}
              m={m}
              box={byKey.get(m.mailbox)}
              showBox={view.mailbox === "all"}
              sent={view.folder === "sent"}
              inTrash={view.folder === "trash"}
              open={openId === m.id}
              selecting={selecting}
              selected={selected.has(m.id)}
              onOpen={() => setOpenId(m.id)}
              onToggle={() => toggle(m.id)}
              onLongPress={() => {
                setSelecting(true);
                setSelected((prev) => new Set(prev).add(m.id));
              }}
              onSwipeLeft={() => bulk([m.id], view.folder === "trash" ? "inbox" : "trash")}
              onSwipeRight={() => bulk([m.id], m.unread ? "read" : "unread")}
            />
          ))}
          {!loading && items.length === 0 && (
            <li className="p-6 text-center text-sm text-neutral-500">
              {boxes.every((b) => b.connected === false) ? "No mailbox is connected yet." : "Nothing here."}
            </li>
          )}
          {(loading || hasMore) && (
            <li className="p-3 text-center">
              {loading ? (
                <span className="text-sm text-neutral-500">Loading…</span>
              ) : (
                <button onClick={() => load(view, page + 1)} className="text-sm text-brand">
                  Load more
                </button>
              )}
            </li>
          )}
        </ul>

        {selecting && (
          <div className="safe-bottom grid grid-cols-5 border-t border-line bg-white">
            {(
              [
                view.folder === "trash"
                  ? { a: "inbox", label: "Restore", icon: <InboxIcon /> }
                  : { a: "trash", label: "Trash", icon: <TrashIcon />, danger: true },
                view.folder === "archive"
                  ? { a: "inbox", label: "Inbox", icon: <InboxIcon /> }
                  : { a: "archive", label: "Archive", icon: <ArchiveIcon /> },
                { a: "read", label: "Read", icon: <MailOpenIcon /> },
                { a: "unread", label: "Unread", icon: <MailDotIcon /> },
                items.some((i) => selected.has(i.id) && !i.flagged)
                  ? { a: "flag", label: "Flag", icon: <FlagIcon /> }
                  : { a: "unflag", label: "Unflag", icon: <FlagIcon filled /> },
              ] as { a: Bulk; label: string; icon: React.ReactNode; danger?: boolean }[]
            ).map((b) => (
              <button
                key={b.label}
                disabled={!selected.size}
                onClick={() => bulk([...selected], b.a)}
                className={`flex flex-col items-center gap-0.5 py-2 text-[11px] disabled:opacity-40 ${b.danger ? "text-brand" : "text-ink"}`}
              >
                {b.icon}
                {b.label}
              </button>
            ))}
          </div>
        )}
      </section>

      <main className={`safe-top min-w-0 flex-1 ${openId ? "block" : "hidden md:block"}`}>
        {openId ? (
          <MessageView
            key={openId}
            id={openId}
            mailbox={byKey.get(openId.split(":")[0])}
            onBack={() => setOpenId(null)}
            onChanged={onChanged}
            act={act}
            onCompose={(kind, detail, bodyText) => setCompose({ kind, detail, bodyText })}
          />
        ) : (
          <div className="flex h-full items-center justify-center bg-paper text-sm text-neutral-500">Pick a message to read it.</div>
        )}
      </main>

      {compose && (
        <Composer
          init={compose}
          mailboxes={boxes}
          onClose={() => setCompose(null)}
          onSent={() => {
            setCompose(null);
            flash("Sent");
            if (view.folder === "sent") load(view, 1);
          }}
        />
      )}

      {toast && (
        <div className="safe-bottom fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-sm text-white shadow-lg">{toast}</div>
      )}
    </div>
  );
}

function SideItem(props: {
  active: boolean;
  onClick: () => void;
  label: string;
  sub?: string;
  color?: string;
  count?: number;
  muted?: boolean;
  hint?: string;
}) {
  return (
    <button
      onClick={props.onClick}
      title={props.hint}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${props.active ? "bg-white shadow-sm ring-1 ring-line" : "hover:bg-black/5"} ${props.muted ? "opacity-50" : ""}`}
    >
      {props.color && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: props.color }} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{props.label}</span>
        {props.sub && <span className="block truncate text-[11px] text-neutral-500">{props.sub}</span>}
      </span>
      {!!props.count && <span className="text-xs font-medium text-brand">{props.count}</span>}
    </button>
  );
}
