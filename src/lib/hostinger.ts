import "server-only";

// Thin client for the Hostinger Mail API (https://api.mail.hostinger.com/api/v1).
// One bearer token per mail order; each token lists the mailboxes it may use on GET /me.

const BASE = "https://api.mail.hostinger.com/api/v1";

export class HostingerError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public params?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export type HAddress = { name?: string | null; address: string };
export type HAttachment = {
  id: string;
  contentType: string;
  sizeBytes: number;
  inline: boolean;
  filename: string | null;
  contentId: string | null;
};
export type HMessage = {
  uid: number;
  path: string;
  date: string;
  flags: string[];
  unseen: boolean;
  size: number;
  subject: string | null;
  from: HAddress | null;
  to: HAddress[] | null;
  cc: HAddress[] | null;
  bcc: HAddress[] | null;
  messageId: string | null;
  inReplyTo: string | null;
  attachments: HAttachment[] | null;
};
export type HFolder = {
  path: string;
  name: string;
  delimiter: string;
  specialUse: string | null;
  messageCount: number;
  unreadCount: number;
};
export type HPagination = { page: number; perPage: number; total: number; totalPages: number };

async function call<T>(
  token: string,
  path: string,
  init: RequestInit & { raw?: boolean } = {},
): Promise<T> {
  // Reads are retried when Hostinger's mail service briefly fails (502/503/504 or a dropped
  // connection), so a short outage doesn't show as an error. Writes such as sending are never
  // retried here, because a retry could send the same mail twice.
  const safe = !init.method || init.method === "GET";
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: init.raw ? "*/*" : "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      cache: "no-store",
      });
    } catch (e) {
      if (safe && attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      throw new HostingerError(0, "ERR_NETWORK", `Hostinger's mail service didn't answer (${(e as Error).message}). The hub tries again on its next refresh.`);
    }
    if (safe && [502, 503, 504].includes(res.status) && attempt < 2) {
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      continue;
    }
    if (init.method !== "DELETE" && res.status === 429 && attempt < 2) {
      const wait = Math.min(Number(res.headers.get("retry-after") || "1"), 5);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) {
      let code = "ERR_HTTP";
      let message =
        res.status >= 500
          ? `Hostinger's mail service is having trouble (${res.status}). The hub tries again on its next refresh.`
          : `Hostinger Mail API ${res.status}`;
      let params: Record<string, unknown> | undefined;
      try {
        const body = await res.json();
        code = body.code || code;
        message = body.error || message;
        params = body.params && typeof body.params === "object" ? body.params : undefined;
      } catch {}
      // On a 422 the API names each field it rejected in params; show those, not just the headline.
      const detail = params
        ? Object.entries(params)
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" ") : String(v)}`)
            .join("; ")
        : "";
      throw new HostingerError(res.status, code, detail ? `${message} (${detail})` : message, params);
    }
    if (init.raw) return res as unknown as T;
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
  throw new HostingerError(429, "ERR_RATE_LIMITED", "Hostinger Mail API rate limit");
}

const enc = encodeURIComponent;

// The API rejects an empty addFlags or removeFlags list, so only send the ones in use.
function flagBody(addFlags: string[], removeFlags: string[]) {
  const body: { addFlags?: string[]; removeFlags?: string[] } = {};
  if (addFlags.length) body.addFlags = addFlags;
  if (removeFlags.length) body.removeFlags = removeFlags;
  return body;
}
export const WEBHOOK_NAME = "Ubik360Hub new mail";
const mb = (id: string) => `/mailboxes/${enc(id)}`;
const fm = (id: string, folder: string) => `${mb(id)}/folders/${enc(folder)}/messages`;

// Resolve mailbox resource ids per token once per server instance.
const meCache = new Map<string, Promise<Map<string, string>>>();

export function mailboxIdsFor(token: string): Promise<Map<string, string>> {
  let p = meCache.get(token);
  if (!p) {
    p = call<{ data: { mailboxes: { resourceId: string; address: string }[] } }>(token, "/me")
      .then((r) => new Map(r.data.mailboxes.map((m) => [m.address.toLowerCase(), m.resourceId])))
      .catch((e) => {
        meCache.delete(token);
        throw e;
      });
    meCache.set(token, p);
  }
  return p;
}

export const hostinger = {
  folders: (t: string, id: string) =>
    call<{ data: HFolder[] }>(t, `${mb(id)}/folders`).then((r) => r.data),

  list: (t: string, id: string, folder: string, page: number, perPage: number) =>
    call<{ data: HMessage[]; pagination: HPagination }>(
      t,
      `${fm(id, folder)}?page=${page}&perPage=${perPage}&sort=-date`,
    ),

  search: (
    t: string,
    id: string,
    folder: string,
    page: number,
    perPage: number,
    criteria: Record<string, unknown>,
  ) =>
    call<{ data: HMessage[]; pagination: HPagination }>(
      t,
      `${fm(id, folder)}/search?page=${page}&perPage=${perPage}&sort=-date`,
      { method: "POST", body: JSON.stringify(criteria) },
    ),

  get: (t: string, id: string, folder: string, uid: string) =>
    call<{ data: HMessage }>(t, `${fm(id, folder)}/${enc(uid)}`).then((r) => r.data),

  text: (t: string, id: string, folder: string, uid: string) =>
    call<{ data: { text: string | null; html: string | null } }>(
      t,
      `${fm(id, folder)}/${enc(uid)}/text`,
    ).then((r) => r.data),

  attachment: (t: string, id: string, folder: string, uid: string, attachmentId: string) =>
    call<Response>(t, `${fm(id, folder)}/${enc(uid)}/attachments/${enc(attachmentId)}`, {
      raw: true,
    }),

  setFlags: (
    t: string,
    id: string,
    folder: string,
    uid: string,
    addFlags: string[],
    removeFlags: string[],
  ) =>
    call(t, `${fm(id, folder)}/${enc(uid)}`, {
      method: "PATCH",
      body: JSON.stringify(flagBody(addFlags, removeFlags)),
    }),

  // Bulk forms: up to 100 UIDs from one folder per call.
  setFlagsMany: (t: string, id: string, folder: string, uids: number[], addFlags: string[], removeFlags: string[]) =>
    call<{ data?: { failed?: { uid: number; error?: string }[] } }>(t, `${fm(id, folder)}/flags`, {
      method: "POST",
      body: JSON.stringify({ uids, ...flagBody(addFlags, removeFlags) }),
    }),

  moveMany: (t: string, id: string, folder: string, uids: number[], targetFolder: string) =>
    call(t, `${fm(id, folder)}/move`, {
      method: "POST",
      body: JSON.stringify({ uids, targetFolder }),
    }),

  move: (t: string, id: string, folder: string, uid: string, targetFolder: string) =>
    call(t, `${fm(id, folder)}/${enc(uid)}/move`, {
      method: "POST",
      body: JSON.stringify({ targetFolder }),
    }),

  createFolder: (t: string, id: string, name: string) =>
    call<{ data?: HFolder }>(t, `${mb(id)}/folders`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }).then((r) => r?.data),

  // Removes the message from the folder for good (no Trash copy). Callers use it only in Trash.
  deleteMessage: (t: string, id: string, folder: string, uid: string) =>
    call(t, `${fm(id, folder)}/${enc(uid)}`, { method: "DELETE", redirect: "error" }).then(() => undefined),

  // Saves a draft in the mailbox's Drafts folder without sending it. Updating replaces the
  // whole draft, and the draft gets a new uid each time.
  createDraft: (t: string, id: string, body: Record<string, unknown>) =>
    call<{ data: { uid: number; folder: string } }>(t, `${mb(id)}/drafts`, {
      method: "POST",
      body: JSON.stringify(body),
    }).then((r) => r.data),
  updateDraft: (t: string, id: string, uid: string, body: Record<string, unknown>) =>
    call<{ data: { uid: number; folder: string } }>(t, `${mb(id)}/drafts/${enc(uid)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }).then((r) => r.data),
  send: (t: string, id: string, body: Record<string, unknown>) =>
    call(t, `${mb(id)}/send`, { method: "POST", body: JSON.stringify(body) }),

  webhooks: (t: string, id: string) =>
    call<{ data: { id?: string; resourceId?: string; name?: string; url?: string }[] }>(
      t,
      `${mb(id)}/webhooks`,
    ).then((r) => (r.data ?? []).map((w) => ({ id: String(w.id ?? w.resourceId ?? ""), name: w.name ?? "", url: w.url ?? "" }))),

  // The secret Hostinger returns is not kept: the hub checks the key in the URL instead.
  createWebhook: (t: string, id: string, url: string) =>
    call(t, `${mb(id)}/webhooks`, {
      method: "POST",
      body: JSON.stringify({
        name: WEBHOOK_NAME,
        description: "Push alert to the hub when mail arrives",
        events: ["message.received"],
        status: "active",
        url,
      }),
    }).then(() => undefined),

  deleteWebhook: (t: string, id: string, webhookId: string) =>
    call(t, `${mb(id)}/webhooks/${enc(webhookId)}`, { method: "DELETE" }).then(() => undefined),
};
