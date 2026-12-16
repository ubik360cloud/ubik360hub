import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { removeSubscription, saveSubscription, type PushSub } from "@/lib/push";

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  try {
    const { subscription, device } = (await request.json()) as { subscription: PushSub; device?: string };
    if (!subscription?.endpoint?.startsWith("https://")) return fail(new Error("Bad subscription"), 400);
    await saveSubscription(subscription, String(device ?? "").slice(0, 80));
    return NextResponse.json({ ok: true });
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
