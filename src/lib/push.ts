import "server-only";
import webpush from "web-push";
import { hubDb } from "./hub-db";

// Web push to the iPhone (works once the hub is added to the Home Screen, iOS 16.4+).
// Subscriptions live in the hub database; without it, push is simply off.

export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

function ready(): boolean {
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!VAPID_PUBLIC_KEY || !priv) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:jose@ubik360.com", VAPID_PUBLIC_KEY, priv);
  return true;
}

export type PushSub = { endpoint: string; keys: { p256dh: string; auth: string } };

export async function saveSubscription(sub: PushSub, device: string) {
  const db = hubDb();
  if (!db) throw new Error("Push alerts need the hub database (HUB_SUPABASE_URL).");
  await db
    .from("hub_push_subscriptions")
    .upsert({ endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, device }, { onConflict: "endpoint" });
}

export async function removeSubscription(endpoint: string) {
  await hubDb()?.from("hub_push_subscriptions").delete().eq("endpoint", endpoint);
}

export async function pushToAll(payload: { title: string; body: string; url: string; tag?: string }) {
  const db = hubDb();
  if (!db || !ready()) return { sent: 0 };
  const { data } = await db.from("hub_push_subscriptions").select("endpoint, p256dh, auth");
  let sent = 0;
  await Promise.all(
    (data ?? []).map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 3600, urgency: "normal" },
        );
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await removeSubscription(s.endpoint);
      }
    }),
  );
  return { sent };
}
