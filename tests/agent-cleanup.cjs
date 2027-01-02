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
  if (name.startsWith("@/")) name = path.resolve("src", name.slice(2));
  if (Object.hasOwn(mocks, name)) return mocks[name];
  return load.call(this, name, parent, main);
};
require.extensions[".ts"] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file,"utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
const { GET } = require("../src/app/api/agent/v1/messages/route.ts");
const { POST } = require("../src/app/api/agent/v1/cleanup/route.ts");
const base = "https://example.org/api/agent/v1/";
const headers = { authorization: "Bearer synthetic", "content-type": "application/json" };
const get = query => GET(new Request(base+"messages?q=flyer&"+query, {headers}));
const post = body => POST(new Request(base+"cleanup", {method:"POST", headers, body: JSON.stringify(body)}));
const item = { id:"demo:INBOX:1", mailbox:"demo", folder:"INBOX", date, from };
const batch = { action:"trash", items:[item] };
async function outcome(body) { return (await (await post(body)).json()).results[0].status; }
(async () => {
  for (const handler of [GET,POST]) assert.equal((await handler(new Request(base))).status,401);
  assert.equal((await get("folder=bad")).status,400);
  assert.equal((await get("folder=trash&mailbox=bad")).status,400);
  for (const [role, expected] of [["trash","Deleted"],["junk","Spam"]]) {
    const r = await (await get("folder="+role+"&page=3")).json();
    assert.equal(r.items[0].uid,"101");
    assert.equal(r.items[0].subject,expected);
    assert.equal(r.items[0].folder,expected);
    assert.equal(r.errors[0].mailbox,"other");
    assert.equal(r.hasMore,false);
  }
  for (const invalid of [{action:"delete"}, {dryRun:"false"}, {items:[item,item]},
    {items:[item,{...item,mailbox:"other"}]}, {items:[{...item,id:item.id+":extra"}]}])
    assert.equal((await post({...batch,dryRun:false,...invalid})).status,400);
  assert.equal(await outcome(batch),"eligible");
  batch.dryRun = false;
  assert.equal(await outcome({...batch,items:[{...item,from:"other@example.org"}]}),"identity_mismatch");
  assert.equal(await outcome({...batch,action:"restore"}),"folder_mismatch");
  assert.equal(writes,0);
  assert.equal(await outcome(batch),"moved");
  assert.equal(folder,"Deleted");
  assert.equal(await outcome(batch),"unavailable_relist");
  assert.equal(writes,1);
  assert.equal(await outcome({action:"restore",dryRun:false,items:[{...item,id:"demo:Deleted:2",folder}]}),"moved");
  assert.equal(folder,"INBOX");
  assert.equal(writes,2);
  const archive = { ...batch, action:"archive", before:"2026-11-24" };
  for (const before of [undefined,"2026-11-25","2026-02-30"]) {
    assert.equal((await post({...archive,before})).status,400);
  }
  from = item.from = "shipnotify@sinalite.com";
  assert.equal(await outcome(batch),"protected");
  assert.equal(await outcome({...archive,dryRun:true}),"eligible");
  date = item.date = "2026-11-24T05:00:00Z";
  assert.equal(await outcome(archive),"outside_cutoff");
  date = item.date = "2026-11-24T04:59:59Z";
  for (const source of ["Deleted","Spam","Archive","Sent","Drafts"]) {
    assert.equal(await outcome({...archive,items:[{...item,id:"demo:"+source+":1",folder:source}]}),"folder_mismatch");
  }
  assert.equal(writes,2);
  const [target] = folders.splice(2,1);
  assert.equal(await outcome(archive),"destination_missing");
  folders.push(target, { ...target, path: "OtherArchive" });
  assert.equal(await outcome(archive),"destination_ambiguous");
  folders.pop();
  folders.push({ path: "Inbox", name: "Inbox" });
  assert.equal(await outcome(archive),"source_ambiguous");
  folders.pop();
  assert.equal(writes,2);
  assert.equal(await outcome(archive),"moved");
  assert.equal(folder,"Archive");
  assert.equal(await outcome(archive),"unavailable_relist");
  assert.equal(await outcome({action:"unarchive",dryRun:false,items:[{...item,id:"demo:Archive:3",folder}]}),"moved");
  assert.equal(folder,"INBOX");
  assert.equal(writes,4);
  console.log("Agent route checks passed");
})().catch(e => {console.error(e); process.exitCode=1;});
