import "server-only";
import { createHmac, randomUUID, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { makeId, parseId } from "./types";
import { inspectTrash } from "./mail";
import { hubDb } from "./hub-db";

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
export type Entry = { item: Item; subject: string; fingerprint: string; address: string };
export type Manifest = {
  id: string; version: number; entries: Entry[]; digest: string; expires: number;
  state: "draft" | "review" | "approved" | "running" | "stopped" | "complete";
  results: string[];
};

function sign(data: unknown) {
  const secret = process.env.HUB_SESSION_SECRET;
  if (!secret || secret.length < 32) throw Error("unconfigured");
  return createHmac("sha256", secret).update("trash-v2/" + JSON.stringify(data)).digest("hex");
}

// Stable field order even after a JSONB round trip.
export function digest(m: Manifest) {
  return sign([m.id, m.expires, m.entries.map(({ item: i, fingerprint, subject, address }) =>
    [i.id, i.uid, i.folder, i.mailbox, i.from, i.date, i.size, fingerprint, subject, address])]);
}

export async function check(item: Item) {
  const { identity, remove, address, subject } = await inspectTrash(item);
  return { entry: { item, address, subject, fingerprint: sign([address, identity]) }, remove };
}

// Only the interactive job that sealed the selection receives this capability.
// Never place it in a review URL, status response or database record.
export function executionKey(id: string) {
  return sign(["execute", id]);
}

export function fresh(): Manifest {
  return { id: randomUUID(), version: 0, entries: [], digest: "", expires: Date.now() + 2*3600000,
    state: "draft", results: [] };
}

// Only the deployed server can open temporary review metadata. Bind it to
// this manifest and keep reconciliation references unlinkable across plans.
function storageKey(id: string) {
  return Buffer.from(sign(["storage", id]), "hex");
}
function sealEntries(m: Manifest) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", storageKey(m.id), nonce);
  const bytes = Buffer.concat([cipher.update(JSON.stringify(m.entries), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString("base64");
}
function openEntries(id: string, encoded: string): Entry[] {
  const bytes = Buffer.from(encoded, "base64");
  const cipher = createDecipheriv("aes-256-gcm", storageKey(id), bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"));
}

function table() {
  const db = hubDb();
  if (!db) throw Error("store unavailable");
  return db.from("hub_trash_manifests");
}
export async function load(id: string): Promise<Manifest> {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw Error("invalid reference");
  const { data, error } = await table().select("*").eq("id", id).single();
  if (error || !data || !data.payload) throw Error("invalid or retired manifest");
  data.entries = openEntries(id, data.payload);
  if (digest(data) !== data.digest) throw Error("invalid manifest");
  return data;
}

// Atomic version check. Losing requests never enter the provider write path.
// The signed selection is immutable once submitted for review.
export async function save(m: Manifest) {
  const version = m.version + 1;
  const update = { version, state: m.state, results: m.results, expires: m.expires, digest: digest(m) };
  const row = !m.version || m.state === "draft" ? {
    ...update, payload: sealEntries(m),
    item_refs: m.entries.map(e => sign(["reference", m.id, e.item.id, e.fingerprint])),
  } : update;
  const query = !m.version ? table().insert({ ...row, id: m.id }) :
    table().update(m.state === "draft" ? row : update).eq("id", m.id).eq("version", m.version);
  const { data, error } = await query.select("version").single();
  if (error || data?.version !== version) throw Error("claim failed");
  Object.assign(m, update);
}
