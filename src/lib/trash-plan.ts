import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { makeId, parseId } from "./types";
import { inspectTrash } from "./mail";

export function parseTrash(value: unknown) {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 6) return null;
  const { id, mailbox, folder, from, date, size } = value as Record<string, unknown>;
  if (typeof id !== "string" || id.length > 512 || typeof from !== "string" ||
      !/^[^@\s*]+@[^@\s*]+$/.test(from) || typeof date !== "string" ||
      !Number.isFinite(Date.parse(date)) || typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) return null;
  try {
    const ref = parseId(id);
    if (!ref || ref.mailbox !== mailbox || ref.folder !== folder || !/^[1-9]\d{0,9}$/.test(ref.uid) ||
        makeId(mailbox, folder, ref.uid) !== id) return null;
    return { ...ref, id, from, date, size };
  } catch { return null; }
}

export type Item = NonNullable<ReturnType<typeof parseTrash>>;
export type Plan = { expires: number; nonce: string; digest: string };
export function sign(kind: "preview" | "approval", data: unknown) {
  const secret = process.env.HUB_SESSION_SECRET;
  if (!secret || secret.length < 32) throw Error("unconfigured");
  return createHmac("sha256", secret).update("trash-v1/" + kind + JSON.stringify(data)).digest("hex");
}
export function matches(expected: string, value: unknown) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(value));
}
export function current(plan: Plan) {
  return plan && Number.isSafeInteger(plan.expires) && plan.expires > Date.now() &&
    plan.expires <= Date.now() + 300000 && typeof plan.nonce === "string" && /^[a-f0-9]{32}$/.test(plan.nonce);
}
export async function inspect(items: Item[]) {
  const checks = [];
  for (const item of items) {
    try { checks.push(await inspectTrash(item)); }
    catch { checks.push(null); }
  }
  return checks;
}
export function digest(items: Item[], checks: Awaited<ReturnType<typeof inspect>>, plan: Pick<Plan,"expires"|"nonce">) {
  return sign("preview", [plan.expires, plan.nonce, items, checks.map(c => c?.identity)]);
}

export function batch(input: unknown): Item[] | null {
  if (!Array.isArray(input) || input.length < 1 || input.length > 5) return null;
  const items = input.map(parseTrash).filter((v): v is Item => !!v);
  if (items.length !== input.length || new Set(items.map(i => i.id)).size !== input.length ||
      new Set(items.map(i => i.mailbox)).size !== 1) return null;
  return items;
}
