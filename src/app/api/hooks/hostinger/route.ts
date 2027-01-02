import { NextResponse } from "next/server";
import { MAILBOXES } from "@/lib/config";
import { hostinger, mailboxIdsFor, type HMessage } from "@/lib/hostinger";
import { pushToAll } from "@/lib/push";
import { bearerMatches, hookKeyMatches } from "@/lib/session";

// Hostinger calls this when mail arrives (event "message.received"). The URL carries
// the mailbox key and a key signed by the hub (see lib/alerts.ts); a webhook secret in
// HOSTINGER_WEBHOOK_SECRETS is also accepted. Only the sender's name and the subject
// go into the alert, never the body.

type Addr = { name?: string | null; address?: string } | null;
type Payload = {
  event?: string;
  type?: string;
  uid?: number | string;
  data?: { uid?: number | string; folder?: string; subject?: string | null; from?: Addr; message?: { uid?: number | string; subject?: string | null; from?: Addr } };
  message?: { uid?: number | string; subject?: string | null; from?: Addr };
};

async function lookUp(token: string, address: string, uid?: string): Promise<HMessage | null> {
  const id = (await mailboxIdsFor(token)).get(address);
  if (!id) return null;
  if (uid) {
    const m = await hostinger.get(token, id, "INBOX", uid).catch(() => null);
    if (m) return m;
  }
  const latest = await hostinger.list(token, id, "INBOX", 1, 1).catch(() => null);
  return latest?.data[0] ?? null;
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const mailbox = MAILBOXES.find((m) => m.key === url.searchParams.get("m"));
  const byUrl = mailbox ? hookKeyMatches(mailbox.key, url.searchParams.get("k")) : false;
  const secrets = (process.env.HOSTINGER_WEBHOOK_SECRETS ?? "").split(",").map((s) => s.trim());
  if (!byUrl && !bearerMatches(request.headers.get("authorization"), secrets)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as Payload;
  const event = body.event ?? body.type;
  if (event && event !== "message.received") return NextResponse.json({ ok: true });

  const inPayload = body.data?.message ?? body.message ?? body.data ?? {};
  let subject = inPayload.subject ?? null;
  let from = inPayload.from ?? null;
  const uidRaw = inPayload.uid ?? body.data?.uid ?? body.uid;
  const uid = uidRaw === undefined ? undefined : String(uidRaw);

  // Read the message from the Mail API when the payload doesn't say who sent it.
  if (mailbox?.source.kind === "hostinger" && (!subject || !from)) {
    const token = process.env[mailbox.source.tokenEnv];
    const m = token ? await lookUp(token, mailbox.address, uid).catch(() => null) : null;
    if (m) {
      subject = subject ?? m.subject;
      from = from ?? m.from;
    }
  }

  const sender = from?.name || from?.address || "New mail";
  await pushToAll({
    title: `${sender} · ${mailbox?.label ?? "Mail"}`,
    body: (subject ?? "").slice(0, 120) || "(no subject)",
    url: mailbox ? `/mail?mailbox=${mailbox.key}` : "/mail",
    tag: mailbox ? `${mailbox.key}-${uid ?? Date.now()}` : undefined,
  });
  return NextResponse.json({ ok: true });
}
