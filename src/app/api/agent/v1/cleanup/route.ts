import { NextResponse } from "next/server";
import { agentGuard } from "@/lib/agent";
import { cleanupOne } from "@/lib/mail";
import { makeId, parseId } from "@/lib/types";

function validate(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const { id, mailbox, folder, from, date } = value as Record<string, unknown>;
  if (Object.keys(value).length !== 5 || typeof id !== "string" || id.length > 512 ||
      typeof from !== "string" || !/^[^@\s*]+@[^@\s*]+$/.test(from) ||
      typeof date !== "string" || !Number.isFinite(Date.parse(date))) return null;
  try {
    const ref = parseId(id);
    if (!ref || ref.mailbox !== mailbox || ref.folder !== folder ||
        !/^(?:[1-9]\d{0,9}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(ref.uid) || makeId(mailbox, folder, ref.uid) !== id) return null;
    return { ...ref, id, from, date };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const blocked = agentGuard(request);
  if (blocked) return blocked;
  const bad = () => NextResponse.json({ error: "Invalid cleanup request" }, { status: 400 });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return bad();
  const body = await request.json().catch(() => null);
  if (!body || Object.keys(body).some(k => !["action", "dryRun", "items", "before"].includes(k))) return bad();
  const { action, before, dryRun = true, items } = body;
  if ((action !== "trash" && action !== "restore" && action !== "archive" && action !== "unarchive") || typeof dryRun !== "boolean" ||
      !Array.isArray(items) || !items.length || items.length > 10) return bad();
  // An exclusive calendar boundary in Colombia. Never permit a more recent
  // cutoff than the approved inventory, even when this batch is retried later.
  if (action === "archive") {
    if (typeof before !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(before) ||
        !Number.isFinite(Date.parse(before)) || new Date(before).toISOString().slice(0,10) !== before ||
        before > "2026-11-24") return bad();
  } else if (before !== undefined) return bad();
  const batch = items.map(validate);
  if (batch.some(item => !item) || new Set(batch.map(item => item?.id)).size !== batch.length) return bad();
  const results = [];
  for (const item of batch) {
    if (!item) return bad();
    const status = await cleanupOne(item, action, dryRun, before).catch(() => "unavailable_relist");
    results.push({ id: item.id, status });
  }
  return NextResponse.json({ action, dryRun, results });
}
