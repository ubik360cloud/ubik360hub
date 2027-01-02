import { NextResponse } from "next/server";
import { makeLoginCode, PENDING_COOKIE } from "@/lib/auth";
import { sendMessage } from "@/lib/mail";

// Emails a sign-in code to the owner's own mailbox. The address is fixed by the
// server, never taken from the form, so this can only ever mail the owner.
const OWNER = process.env.HUB_OWNER_EMAIL || "jose@ubik360.com";
const FROM_MAILBOX = process.env.HUB_LOGIN_MAILBOX || "jose-ubik";

// One code a minute per server instance, so the button can't flood the inbox.
let lastSent = 0;

export async function POST(request: Request) {
  const form = await request.formData();
  const next = String(form.get("next") ?? "/mail");
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/mail";
  const back = (q: string) =>
    NextResponse.redirect(new URL(`/login?${q}&next=${encodeURIComponent(safeNext)}`, request.url), 303);

  if (Date.now() - lastSent < 60_000) return back("step=code&wait=1");

  const { code, pending, maxAge } = makeLoginCode();
  try {
    await sendMessage(
      {
        mailbox: FROM_MAILBOX,
        to: [{ address: OWNER }],
        cc: [],
        bcc: [],
        subject: `Ubik360Hub sign-in code: ${code}`,
        text: `Your Ubik360Hub sign-in code is ${code}\n\nIt works for 10 minutes, in the browser or app where you asked for it.\nIf you didn't ask for it, you can ignore this email.`,
        attachments: [],
      },
      `login-${pending}`,
    );
  } catch (e) {
    console.error("sign-in code email failed", e);
    return back("error=send");
  }
  lastSent = Date.now();
  const res = back("step=code");
  res.cookies.set(PENDING_COOKIE, pending, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/api/login",
    maxAge,
  });
  return res;
}
