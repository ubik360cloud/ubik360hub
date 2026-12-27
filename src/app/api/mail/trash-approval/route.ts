import { guard } from "@/lib/http";
import { load, save } from "@/lib/trash-plan";

export async function POST(request: Request) {
  const blocked = await guard(request, { write: true });
  if (blocked) return blocked;
  try {
    const body = await request.json();
    const m = await load(body.id);
    if (body.confirm !== "PERMANENTLY DELETE THIS PLAN" || body.digest !== m.digest ||
        m.state !== "review" || Date.now() >= m.expires) return new Response(null, { status: 409 });
    m.state = "approved";
    m.expires = Date.now() + 60*60000;
    await save(m);
    return new Response(null, { status: 204 });
  } catch { return new Response(null, { status: 409 }); }
}
