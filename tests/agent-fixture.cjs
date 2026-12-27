// Run in a standalone process with node tests/agent-cleanup.cjs
const assert = require("node:assert/strict");
const Module = require("node:module");
const ts = require("typescript");
const fs = require("node:fs");
const path = require("node:path");
const box = { key: "demo", address: "demo@example.org", source: { kind: "hostinger", tokenEnv: "FIXTURE" } };
const other = { key: "other", source: { kind: "ouner" } };
const boxes = [box, other];
let date = "2026-11-24T04:59:59Z";
let from = "offers@example.org";
let folder = "INBOX", writes = 0;
const folders = [
  { path: "INBOX", name: "Inbox" },
  { path: "Deleted", name: "Corbeille", specialUse: "\\Trash" },
  { path: "Archive", name: "Archive" },
  { path: "Spam", name: "Spam" },
];
const hostinger = {
  folders: async () => folders,
  search: async (_, id, location, page, size, criteria) => {
    assert.equal(criteria.text, "flyer");
    return { pagination: { total: 150 }, data: Array.from({length: Math.min(size,150-(page-1)*size)}, (_, i) => ({
      uid: (page - 1) * size + i + 1, date, from: { address: from }, subject: location,
    })) };
  },
  get: async (_, id, source, uid) => {
    if (source !== folder) throw Error("gone");
    return { uid, date, from: { address: from } };
  },
  move: async (_, id, source, uid, target) => {
    writes++;
    folder = target;
  },
};
const mocks = {
  "server-only": {}, "./ouner-source": {},
  "./hostinger": { hostinger, mailboxIdsFor: async () => new Map([[box.address, "test"]]) },
  "./config": { MAILBOXES: boxes, isConfigured: () => true, aliasesHit: () => [],
    mailboxByKey: k => boxes.find(b => b.key === k) },
};
process.env.HUB_AGENT_TOKEN = process.env.FIXTURE = "synthetic";
global.fetch = async () => { throw Error("network disabled"); };
const load = Module._load;
Module._load = function(name, parent, main) {
  if (name === "@/lib/config") return mocks["./config"];
  if (Object.hasOwn(mocks, name)) return mocks[name];
  if (name.startsWith("@/")) name = path.resolve("src", name.slice(2));
  if (Object.hasOwn(mocks, name)) return mocks[name];
  return load.call(this, name, parent, main);
};
require.extensions[".ts"] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file,"utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
module.exports = { hostinger, folders, mocks,
  get writes() { return writes; }, get folder() { return folder; },
  set date(value) { date = value; }, get date() { return date; },
  set from(value) { from = value; }, get from() { return from; } };
