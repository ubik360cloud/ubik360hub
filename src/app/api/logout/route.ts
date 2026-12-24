import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth";
import { guard } from "@/lib/http";

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  const res = NextResponse.redirect(new URL("/login", request.url), 303);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
