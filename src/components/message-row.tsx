"use client";
import { useRef, useState } from "react";
import type { MessageSummary } from "@/lib/types";
import { CheckIcon, ClipIcon, FlagIcon, MailDotIcon, MailOpenIcon, TrashIcon, InboxIcon } from "./icons";
import { aliasLabel, type MailboxState, shortDate, who } from "./ui";

// One line of the message list. On the phone: swipe left to trash (or restore, in
// Trash), swipe right to mark read or unread, press and hold to start selecting.

type Props = {
  m: MessageSummary;
  box?: MailboxState;
  showBox: boolean;
  sent: boolean;
  inTrash: boolean;
  open: boolean;
  selecting: boolean;
  selected: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onLongPress: () => void;
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
};

const LEFT_AT = 96; // px of swipe left that trashes
const RIGHT_AT = 72; // px of swipe right that toggles read

export function MessageRow(p: Props) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; horizontal: boolean | null } | null>(null);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const swiped = useRef(false);

  const clearPress = () => {
    if (press.current) clearTimeout(press.current);
    press.current = null;
  };

  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    start.current = { x: t.clientX, y: t.clientY, horizontal: null };
    pressed.current = false;
    swiped.current = false;
    clearPress();
    press.current = setTimeout(() => {
      pressed.current = true;
      if (navigator.vibrate) navigator.vibrate(10);
      p.onLongPress();
    }, 450);
  }

  function onTouchMove(e: React.TouchEvent) {
    const s = start.current;
    if (!s) return;
    const t = e.touches[0];
    const mx = t.clientX - s.x;
    const my = t.clientY - s.y;
    if (Math.abs(mx) > 8 || Math.abs(my) > 8) clearPress();
    if (s.horizontal === null && (Math.abs(mx) > 10 || Math.abs(my) > 10)) s.horizontal = Math.abs(mx) > Math.abs(my) * 1.3;
    if (s.horizontal) swiped.current = true;
    if (s.horizontal && !p.selecting) setDx(Math.round(Math.max(-160, Math.min(120, mx))));
  }

  function onTouchEnd() {
    clearPress();
    const d = dx;
    start.current = null;
    setDx(0);
    if (d <= -LEFT_AT) p.onSwipeLeft();
    else if (d >= RIGHT_AT) p.onSwipeRight();
  }

  function onClick() {
    if (pressed.current) {
      pressed.current = false;
      return;
    }
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    if (p.selecting) p.onToggle();
    else p.onOpen();
  }

  const m = p.m;
  return (
    <li className="relative overflow-hidden border-b border-line select-none">
      {dx !== 0 && (
        <div className="absolute inset-0 flex items-center justify-between text-sm font-medium text-white">
          <div className={`flex h-full items-center gap-2 bg-sage px-4 ${dx > 0 ? "" : "invisible"}`} style={{ width: Math.max(dx, 0) }}>
            {m.unread ? <MailOpenIcon className="h-5 w-5 shrink-0" /> : <MailDotIcon className="h-5 w-5 shrink-0" />}
          </div>
          <div className={`ml-auto flex h-full items-center justify-end gap-2 px-4 ${p.inTrash ? "bg-ink" : "bg-brand"} ${dx < 0 ? "" : "invisible"}`} style={{ width: Math.max(-dx, 0) }}>
            {p.inTrash ? <InboxIcon className="h-5 w-5 shrink-0" /> : <TrashIcon className="h-5 w-5 shrink-0" />}
          </div>
        </div>
      )}
      <button
        onClick={onClick}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onContextMenu={(e) => {
          e.preventDefault();
          p.onLongPress();
        }}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        className={`relative flex w-full items-start gap-2 px-3 py-2.5 text-left [touch-action:pan-y] ${dx ? "" : "transition-transform"} ${p.open || p.selected ? "bg-paper" : "bg-white hover:bg-paper"}`}
      >
        {p.selecting ? (
          <span
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${p.selected ? "border-brand bg-brand text-white" : "border-neutral-300"}`}
            aria-hidden
          >
            {p.selected && <CheckIcon className="h-3.5 w-3.5" />}
          </span>
        ) : m.unread ? (
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand" />
        ) : (
          <span className="h-2 w-2 shrink-0" />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={`min-w-0 flex-1 truncate text-sm ${m.unread ? "font-semibold" : ""}`}>
              {p.sent ? `To: ${who(m.to[0])}` : who(m.from)}
            </span>
            {m.flagged && <FlagIcon filled className="h-3.5 w-3.5 shrink-0 text-brand" />}
            {m.hasAttachments && <ClipIcon className="h-3.5 w-3.5 shrink-0 text-neutral-500" />}
            <span className="shrink-0 text-xs text-neutral-500">{shortDate(m.date)}</span>
          </span>
          <span className={`block truncate text-sm ${m.unread ? "text-ink" : "text-neutral-600"}`}>{m.subject}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            {p.box && p.showBox && (
              <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: p.box.color }} />
                {p.box.address}
              </span>
            )}
            {m.aliases.map((a) => (
              <span key={a} title={`Sent to the alias ${a}`} className="rounded-full bg-sage/15 px-1.5 py-px text-[10px] font-medium text-sage">
                via {aliasLabel(a)}
              </span>
            ))}
          </span>
        </span>
      </button>
    </li>
  );
}
