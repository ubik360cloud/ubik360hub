import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// The hub's own small database: push subscriptions and flags for mailboxes
// whose source can't store a flag (jose@ouner.io). Optional: without it the
// hub still reads and sends mail, it just can't push or flag that one mailbox.

let client: SupabaseClient | null | undefined;

export function hubDb(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = process.env.HUB_SUPABASE_URL;
  const key = process.env.HUB_SUPABASE_SECRET_KEY;
  client = url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;
  return client;
}

export async function localFlags(mailbox: string, uids: string[]): Promise<Set<string>> {
  const db = hubDb();
  if (!db || uids.length === 0) return new Set();
  const { data } = await db.from("hub_flags").select("uid").eq("mailbox", mailbox).in("uid", uids);
  return new Set((data ?? []).map((r) => String(r.uid)));
}

export async function setLocalFlag(mailbox: string, uid: string, flagged: boolean) {
  const db = hubDb();
  if (!db) throw new Error("Flags for this mailbox need the hub database (HUB_SUPABASE_URL).");
  if (flagged) {
    await db.from("hub_flags").upsert({ mailbox, uid }, { onConflict: "mailbox,uid" });
  } else {
    await db.from("hub_flags").delete().eq("mailbox", mailbox).eq("uid", uid);
  }
}
