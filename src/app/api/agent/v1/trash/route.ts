import { agentGuard } from "@/lib/agent";
import { check, executionKey, fresh, load, parseTrash, save, type Manifest } from "@/lib/trash-plan";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
function summary(m: Manifest) {
  return { id: m.id, version: m.version, state: m.state, count: m.entries.length,
    expires: m.expires, digest: m.digest };
}
const conflict = () => reply({ error: "Check manifest status before proceeding" }, 409);

export async function POST(request: Request) {
  const blocked = agentGuard(request);
  if (blocked) return blocked;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return reply({}, 400);
  const fields = Object.keys(body).sort().join();
  try {
    const start = body.action === "preview" && fields === "action,items";
    const m = start ? fresh() : await load(body.id);
    if (body.action === "status" && fields === "action,id")
      return reply({ ...summary(m), results: m.results });
    if (Date.now() >= m.expires || (!start && body.version !== m.version)) return conflict();

    if (body.action === "preview" && (start || fields === "action,id,items,version")) {
      if (m.state !== "draft" || !Array.isArray(body.items) || !body.items.length ||
          body.items.length > 5 || body.items.length + m.entries.length > 1200) return reply({}, 400);
      for (const raw of body.items) {
        const item = parseTrash(raw);
        if (!item || m.entries.some(e => e.item.id === item.id)) return reply({}, 400);
        m.entries.push((await check(item)).entry);
        m.results.push("pending");
      }
      await save(m);
      return reply(summary(m));
    }
    if (body.action === "seal" && fields === "action,digest,id,version" && m.state === "draft" && body.digest === m.digest) {
      m.state = "review";
      m.expires = Date.now() + 15*60000;
      await save(m);
      return reply({ ...summary(m), key: executionKey(m.id), review: "/trash-review/" + m.id });
    }
    if (body.action !== "execute" || fields !== "action,digest,id,key,version" || body.key !== executionKey(m.id) ||
        body.digest !== m.digest || m.state !== "approved") return conflict();
    const first = m.results.indexOf("pending");
    if (first < 0) return conflict();
    const slice = m.entries.slice(first, first + 5);
    m.state = "running";
    await save(m);
    // A crash leaves running locked. Never reclaim an interrupted slice.
    for (const [offset, entry] of slice.entries()) {
      const i = first + offset;
      m.results[i] = "checking";
      await save(m);
      const current = await check(entry.item).catch(() => null);
      if (!current || current.entry.fingerprint !== entry.fingerprint || Date.now() >= m.expires) {
        m.results[i] = "unverified";
        m.state = "stopped";
      } else {
        try {
          await current.remove();
          m.results[i] = "accepted_relist";
        } catch {
          m.results[i] = "unknown_relist";
          m.state = "stopped";
        }
      }
      await save(m);
      if (m.state === "stopped") break;
    }
    if (m.state === "running") {
      m.state = m.results.includes("pending") ? "approved" : "complete";
      await save(m);
    }
    return reply({ ...summary(m), first, results: m.results.slice(first, first + slice.length) });
  } catch { return conflict(); }
}
