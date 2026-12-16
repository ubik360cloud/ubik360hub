import "server-only";
import { createHash } from "node:crypto";
import webpush from "web-push";
import { blobReady, listPaths, readJson, removePath, writeJson } from "./blob-store";
import { hubDb } from "./hub-db";

// Web push to the iPhone (works once the hub is opened from the Home Screen, iOS 16.4+).
// Subscriptions and the hub's own VAPID key pair live in the private Blob store.
// The key pair is made by the hub itself the first time alerts are turned on, unless
// NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set. The hub database
// (HUB_SUPABASE_URL) still works as the subscription store if there is no Blob store.

export type PushSub = { endpoint: string; keys: { p256dh: string; auth: string } };
type Stored = PushSub & { device: string; since: string };
type Vapid = { publicKey: string; privateKey: string };

const VAPID_PATH = "hub/vapid.json";
const SUB_PREFIX = "hub/push-subscriptions/";
const subPath = (endpoint: string) =>
  `${SUB_PREFIX}${createHash("sha256").update(endpoint).digest("hex").slice(0, 40)}.json`;

export function storeReady(): boolean {
  return blobReady() || hubDb() !== null;
}

export async function vapidKeys(create = false): Promise<Vapid | null> {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  if (!blobReady()) return null;
  const saved = await readJson<Vapid>(VAPID_PATH);
  if (saved?.publicKey && saved.privateKey) return saved;
  if (!create) return null;
  const made = webpush.generateVAPIDKeys();
  try {
    await writeJson(VAPID_PATH, made, false);
    return made;
  } catch {
    // Another request made the pair first: use that one.
    return readJson<Vapid>(VAPID_PATH);
  }
}

async function useVapid(): Promise<boolean> {
  const v = await vapidKeys();
  if (!v) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:jose@ubik360.com", v.publicKey, v.privateKey);
  return true;
}

export async function saveSubscription(sub: PushSub, device: string) {
  if (blobReady()) {
    const row: Stored = { ...sub, device, since: new Date().toISOString() };
    await writeJson(subPath(sub.endpoint), row);
    return;
  }
  const db = hubDb();
  if (!db) throw new Error("Alerts need a Blob store connected to the hub in Vercel.");
  await db
    .from("hub_push_subscriptions")
    .upsert({ endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, device }, { onConflict: "endpoint" });
}

export async function removeSubscription(endpoint: string) {
  if (blobReady()) return removePath(subPath(endpoint));
  await hubDb()?.from("hub_push_subscriptions").delete().eq("endpoint", endpoint);
}

async function allSubscriptions(): Promise<PushSub[]> {
  if (blobReady()) {
    const paths = await listPaths(SUB_PREFIX);
    const rows = await Promise.all(paths.map((p) => readJson<Stored>(p)));
    return rows.filter((r): r is Stored => Boolean(r?.endpoint && r.keys));
  }
  const db = hubDb();
  if (!db) return [];
  const { data } = await db.from("hub_push_subscriptions").select("endpoint, p256dh, auth");
  return (data ?? []).map((s) => ({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }));
}

export type PushPayload = { title: string; body: string; url: string; tag?: string };

export async function pushTo(subs: PushSub[], payload: PushPayload) {
  if (!(await useVapid())) return { sent: 0 };
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(s, JSON.stringify(payload), { TTL: 3600, urgency: "high" });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await removeSubscription(s.endpoint);
      }
    }),
  );
  return { sent };
}

export async function pushToAll(payload: PushPayload) {
  return pushTo(await allSubscriptions(), payload);
}
