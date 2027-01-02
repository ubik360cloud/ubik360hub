import { NextResponse } from "next/server";
import { fail, guard } from "@/lib/http";
import { mailboxStatuses } from "@/lib/mail";

export async function GET(request: Request) {
  const blocked = await guard(request);
  if (blocked) return blocked;
  try {
    return NextResponse.json({ mailboxes: await mailboxStatuses() });
  } catch (e) {
    return fail(e);
  }
}
