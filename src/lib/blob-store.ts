import "server-only";
import { del, get, list, put } from "@vercel/blob";

// Small private JSON store on Vercel Blob. Vercel adds BLOB_READ_WRITE_TOKEN to the
// project when a Blob store is connected to it, so no secret is typed by hand.

export const blobReady = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

export async function readJson<T>(pathname: string): Promise<T | null> {
  const res = await get(pathname, { access: "private", useCache: false }).catch(() => null);
  if (!res || res.statusCode !== 200) return null;
  try {
    return JSON.parse(await new Response(res.stream).text()) as T;
  } catch {
    return null;
  }
}

export async function writeJson(pathname: string, value: unknown, overwrite = true) {
  await put(pathname, JSON.stringify(value), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: overwrite,
  });
}

export async function listPaths(prefix: string): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    out.push(...page.blobs.map((b) => b.pathname));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return out;
}

export async function removePath(pathname: string) {
  await del(pathname).catch(() => {});
}
