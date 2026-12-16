import { NextResponse } from "next/server";
import { MAILBOXES } from "@/lib/config";
import { mailboxIdsFor } from "@/lib/hostinger";
import { pushToAll } from "@/lib/push";
import { bearerMatches } from "@/lib/session";

// Hostinger calls this when mail arrives (event "message.received"), with the
// webhook's secret as a bearer token. The hub turns it into a push alert.
// Only the sender's name and the subject go into the alert, never the body.

type Payload = {
  event?: string;
  mailboxResourceId?: string;
  mailbox?: { resourceId?: string; address?: string };
  data?: {
    mailboxResourceId?: string;
    address?: string;
    folder?: string;
    message?: { subject?: string | null; from?: { name?: string | null; address?: string } | null };
    subject?: string | null;
    from?: { name?: string | null; address?: string } | null;
  };
};

async function findMailbox(resourceId?: string, address?: string) {
  if (address) {
    const m = MAILBOXES.find((x) => x.address === address.toLowerCase());
    if (m) return m;
  }
  if (!resourceId) return undefined;
  for (const m of MAILBOXES) {
    if (m.source.kind !== "hostinger") continue;
    const token = process.env[m.source.tokenEnv];
    if (!token) continue;
    const ids = await mailboxIdsFor(token).catch(() => null);
    if (ids?.get(m.address) === resourceId) return m;
  }
  return undefined;
}

export async function POST(request: Request) {
  const secrets = (process.env.HOSTINGER_WEBHOOK_SECRETS ?? "").split(",").map((s) => s.trim());
  if (!bearerMatches(request.headers.get("authorization"), secrets)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as Payload;
  if (body.event && body.event !== "message.received") return NextResponse.json({ ok: true });
  const d = body.data ?? {};
  const mailbox = await findMailbox(
    d.mailboxResourceId ?? body.mailboxResourceId ?? body.mailbox?.resourceId,
    d.address ?? body.mailbox?.address,
  );
  const msg = d.message ?? d;
  const sender = msg.from?.name || msg.from?.address || "Someone";
  const subject = (msg.subject ?? "").slice(0, 120) || "New message";
  await pushToAll({
    title: `${sender} · ${mailbox?.label ?? "Mail"}`,
    body: subject,
    url: mailbox ? `/mail?mailbox=${mailbox.key}` : "/mail",
    tag: mailbox?.key,
  });
  return NextResponse.json({ ok: true });
}
