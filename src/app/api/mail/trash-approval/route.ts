import { guard } from "@/lib/http";
import { batch, current, digest, inspect, matches, sign } from "@/lib/trash-plan";

// Interactive owner session only. The monitoring bearer cannot issue approvals.
export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  const body = await request.json().catch(() => null);
  const items = batch(body?.items);
  const plan = body?.plan;
  if (!items || !current(plan) || body.confirm !== "PERMANENTLY DELETE THIS PLAN")
    return new Response(null, { status: 400 });
  const checks = await inspect(items);
  if (checks.includes(null) || !current(plan) || !matches(digest(items, checks, plan), plan.digest))
    return new Response(null, { status: 409 });
  return Response.json({ approval: sign("approval", plan.digest) }, { headers: { "Cache-Control": "no-store" } });
}
