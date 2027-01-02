"use client";
import type { Address, MessageSummary } from "@/lib/types";

export type MailboxLite = { key: string; address: string; label: string; unit: string; color: string };
export type MailboxState = MailboxLite & { connected?: boolean; unread?: number; error?: string };

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 401) {
    window.location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error("Signed out");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Error ${res.status}`);
  return data as T;
}

export function postJson<T>(url: string, body: unknown, method = "POST") {
  return api<T>(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export function who(a: Address | undefined): string {
  if (!a) return "";
  return a.name?.trim() || a.address;
}

export function fullAddr(a: Address): string {
  return a.name ? `${a.name} <${a.address}>` : a.address;
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  const days = (now.getTime() - d.getTime()) / 86_400_000;
  if (days < 6) return d.toLocaleDateString(undefined, { weekday: "short" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function longDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** "orders@360printstudio.com" -> "orders@" */
export function aliasLabel(a: string): string {
  return a.split("@")[0] + "@";
}

export type ComposeMode =
  | { kind: "new" }
  | { kind: "reply" | "replyAll" | "forward"; original: MessageSummary & { cc?: Address[] }; bodyText: string };
