import { fail, guard } from "@/lib/http";
import { getAttachment } from "@/lib/mail";
import { parseId } from "@/lib/types";

export async function GET(request: Request) {
  const blocked = await guard(request);
  if (blocked) return blocked;
  const p = new URL(request.url).searchParams;
  const ref = parseId(p.get("id") ?? "");
  const att = p.get("att");
  const name = (p.get("name") ?? "file").replace(/[\r\n"]/g, "_");
  if (!ref || !att) return fail(new Error("Bad attachment"), 400);
  try {
    const res = await getAttachment(ref.mailbox, ref.folder, ref.uid, att);
    if (!res.ok) return fail(new Error("File not found"), 404);
    const type = res.headers.get("content-type") ?? "application/octet-stream";
    // Always download: a file from a stranger never runs inside the hub.
    return new Response(res.body, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return fail(e);
  }
}
