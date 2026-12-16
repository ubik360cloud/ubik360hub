import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { storeReady, vapidKeys } from "@/lib/push";

// The public half of the hub's push key pair, for the browser's subscribe call.
export async function GET(request: Request) {
  const blocked = await guard(request);
  if (blocked) return blocked;
  try {
    if (!storeReady()) throw new Error("Alerts need a Blob store connected to the hub in Vercel.");
    const keys = await vapidKeys(true);
    if (!keys) throw new Error("Alerts need a Blob store connected to the hub in Vercel.");
    return NextResponse.json({ publicKey: keys.publicKey });
  } catch (e) {
    return fail(e);
  }
}
