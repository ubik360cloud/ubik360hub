import "server-only";
import { MAILBOXES, type MailboxConfig } from "./config";
import { hostinger, mailboxIdsFor, WEBHOOK_NAME } from "./hostinger";
import { hookKey } from "./session";

// New-mail alerts: one Hostinger "message.received" webhook per tracked mailbox,
// pointing at /api/hooks/hostinger with the mailbox key and a signed key in the URL.
// The hub makes them itself with the Mail API tokens it already has.

export function hubBaseUrl(requestUrl: string): string {
  if (process.env.HUB_URL?.startsWith("https://")) return process.env.HUB_URL.replace(/\/$/, "");
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (prod) return `https://${prod}`;
  return new URL(requestUrl).origin;
}

export function hookUrl(base: string, mailboxKey: string): string {
  return `${base}/api/hooks/hostinger?m=${encodeURIComponent(mailboxKey)}&k=${hookKey(mailboxKey)}`;
}

export type HookStatus = { mailbox: string; ok: boolean; note: string };

async function ensureOne(base: string, m: MailboxConfig): Promise<HookStatus> {
  if (m.source.kind !== "hostinger") return { mailbox: m.address, ok: false, note: "no alerts for this source yet" };
  const token = process.env[m.source.tokenEnv];
  if (!token) return { mailbox: m.address, ok: false, note: `${m.source.tokenEnv} is not set` };
  try {
    const id = (await mailboxIdsFor(token)).get(m.address);
    if (!id) return { mailbox: m.address, ok: false, note: "the Mail API key doesn't cover this mailbox" };
    const want = hookUrl(base, m.key);
    const hooks = await hostinger.webhooks(token, id);
    if (hooks.some((h) => h.url === want)) return { mailbox: m.address, ok: true, note: "already on" };
    // Replace an older hub webhook for this mailbox (for example after the secret changed).
    for (const h of hooks) {
      if (h.id && (h.name === WEBHOOK_NAME || h.url.startsWith(`${base}/api/hooks/hostinger`))) {
        await hostinger.deleteWebhook(token, id, h.id).catch(() => {});
      }
    }
    await hostinger.createWebhook(token, id, want);
    return { mailbox: m.address, ok: true, note: "turned on" };
  } catch (e) {
    return { mailbox: m.address, ok: false, note: (e as Error).message };
  }
}

export async function ensureWebhooks(base: string): Promise<HookStatus[]> {
  return Promise.all(MAILBOXES.map((m) => ensureOne(base, m)));
}
