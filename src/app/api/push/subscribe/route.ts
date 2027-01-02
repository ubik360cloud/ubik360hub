import { NextResponse } from "next/server";
import { ensureWebhooks, hubBaseUrl } from "@/lib/alerts";
import { fail, guard } from "@/lib/http";
import { pushTo, removeSubscription, saveSubscription, type PushSub } from "@/lib/push";

// Turning alerts on saves this device, makes sure every tracked mailbox has its
// Hostinger webhook, and sends one test alert to this device.
export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  try {
    const { subscription, device } = (await request.json()) as { subscription: PushSub; device?: string };
    if (!subscription?.endpoint?.startsWith("https://") || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return fail(new Error("Bad subscription"), 400);
    }
    await saveSubscription(subscription, String(device ?? "").slice(0, 80));
    const hooks = await ensureWebhooks(hubBaseUrl(request.url));
    const on = hooks.filter((h) => h.ok).length;
    await pushTo([subscription], {
      title: "Ubik360Hub",
      body: `Alerts are on for ${on} of ${hooks.length} mailboxes.`,
      url: "/mail",
      tag: "hub-test",
    });
    return NextResponse.json({ ok: true, hooks });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  const { endpoint } = (await request.json()) as { endpoint: string };
  await removeSubscription(endpoint);
  return NextResponse.json({ ok: true });
}
