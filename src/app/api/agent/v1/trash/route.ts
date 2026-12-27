import { randomBytes } from "node:crypto";
import { agentGuard } from "@/lib/agent";
import { hubDb } from "@/lib/hub-db";
import { batch, current, digest, inspect, matches, sign } from "@/lib/trash-plan";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const blocked = agentGuard(request);
  if (blocked) return blocked;
  const body = await request.json().catch(() => null);
  const items = batch(body?.items);
  const preview = body?.action === "preview";
  if (!items || (!preview && body.action !== "delete") ||
      Object.keys(body).sort().join() !== (preview ? "action,items" : "action,approval,items,plan"))
    return reply({ error: "Invalid plan" }, 400);
  const plan = preview ? { expires: Date.now() + 300000, nonce: randomBytes(16).toString("hex") } : body.plan;
  if (!preview && (!current(plan) || typeof plan.digest !== "string" ||
      !matches(sign("approval", plan.digest), body.approval))) return reply({ error: "Approval required" }, 403);

  const checks = await inspect(items);
  const results = items.map(({ id }, i) => ({ id, status: checks[i] ? "not_attempted" : "unverified" }));
  if (checks.includes(null) || !current(plan)) return reply({ results }, 409);
  const expected = digest(items, checks, plan);
  if (preview) return reply({ plan: { ...plan, digest: expected }, results: results.map(r => ({ ...r, status: "eligible" })) });
  if (!matches(expected, plan.digest)) return reply({ results }, 409);

  // Claim before any provider write. Never release on partial success or timeout.
  try {
    const db = hubDb();
    if (!db) return reply({ results }, 503);
    const { error } = await db.from("hub_trash_claims").insert({ digest: expected });
    if (error) return reply({ results }, error.code === "23505" ? 409 : 503);
  } catch { return reply({ results }, 503); }

  for (const [i, item] of items.entries()) {
    const [fresh] = await inspect([item]);
    checks[i] = fresh;
    if (!fresh || !current(plan) || !matches(digest(items, checks, plan), expected)) {
      results[i].status = "unverified";
      break;
    }
    try {
      await fresh.remove();
      results[i].status = "accepted_relist";
    } catch {
      results[i].status = "unknown_relist";
      break;
    }
  }
  return reply({ results });
}
