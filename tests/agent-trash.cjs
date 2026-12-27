const assert = require("node:assert/strict");
const { hostinger, folders, mocks, date, from } = require("./agent-fixture.cjs");
process.env.HUB_SESSION_SECRET = "synthetic-only".repeat(4);
const claims = new Set();
let owner = false, deleted = 0, changed = false, fail = false, mutate = false;
mocks["@/lib/http"] = { guard: async (_, opts) => owner && opts.write ? null : new Response(null,{status:401}) };
mocks["@/lib/hub-db"] = { hubDb: () => ({ from: () => ({ insert: ({ digest }) => {
  if (claims.has(digest)) return {error:{code:"23505"}};
  claims.add(digest);
  if (mutate) changed = true;
  return {};
} }) }) };
folders[1].path = "INBOX.Trash";
hostinger.get = async (_, id, path, uid) => ({
  uid: Number(uid), path, from:{address:from}, date, size:123, messageId: changed ? "different" : "stable",
});
hostinger.deleteMessage = async (_, id, path) => {
  assert.equal(path, "INBOX.Trash");
  deleted++;
  if (fail) throw Error("uncertain response");
};
const agent = require("../src/app/api/agent/v1/trash/route.ts").POST;
const approve = require("../src/app/api/mail/trash-approval/route.ts").POST;
const call = (body, handler = agent, auth = true) => handler(new Request("https://example.org/api", {
  method:"POST", headers:auth ? {authorization:"Bearer synthetic"} : {}, body:JSON.stringify(body),
}));
const item = {id:"demo:INBOX.Trash:1", mailbox:"demo", folder:"INBOX.Trash", from, date, size:123};
const preview = {action:"preview",items:[item]};
async function prepare(items) {
  const {plan} = await (await call({...preview,items})).json();
  assert.ok(plan);
  const approvalRequest = {items,plan,confirm:"PERMANENTLY DELETE THIS PLAN"};
  owner = false;
  assert.equal((await call(approvalRequest,approve)).status,401);
  owner = true;
  const {approval} = await (await call(approvalRequest,approve)).json();
  assert.ok(approval);
  return {action:"delete",items,plan,approval};
}
(async () => {
  assert.equal((await call(preview,agent,false)).status,401);
  for (const folder of ["INBOX","Archive","Sent","Drafts","Spam","Junk","Custom","*"]) {
    assert.equal((await call({...preview,items:[{...item,folder,id:"demo:"+folder+":1"}]})).status,409);
  }
  for (const patch of [{id:"*"}, {mailbox:"other"}, {folder:"INBOX"}, {size:124},
    {from:"different@example.org"}, {date:"2025-01-01"}, {mailbox:"other",id:"other:INBOX.Trash:1"}])
    assert.ok((await call({...preview,items:[{...item,...patch}]})).status>=400);
  for (const items of [[],[item,item],Array(6).fill(item)]) assert.equal((await call({...preview,items})).status,400);
  folders.push({...folders[1]});
  assert.equal((await call(preview)).status,409);
  folders.pop();
  const second = {...item,id:"demo:INBOX.Trash:2"};
  const req = await prepare([item,second]);
  assert.equal((await call({...req,approval:"wrong"})).status,403);
  assert.equal((await call({...req,plan:{...req.plan,expires:1}})).status,403);
  assert.equal((await call({...req,items:[item]})).status,409);
  changed = true;
  assert.equal((await call(req)).status,409);
  changed = false;
  mutate = true;
  assert.equal((await (await call(req)).json()).results[0].status,"unverified");
  assert.equal(deleted,0);
  changed = mutate = false;
  const valid = await prepare([item]);
  assert.equal((await (await call(valid)).json()).results[0].status,"accepted_relist");
  assert.equal((await call(valid)).status,409);
  assert.equal(deleted,1);
  fail = true;
  const uncertain = await prepare([item,second]);
  assert.deepEqual((await (await call(uncertain)).json()).results.map(r=>r.status),["unknown_relist","not_attempted"]);
  assert.equal((await call(uncertain)).status,409);
  assert.equal(deleted,2);
  console.log("Trash handler checks passed");
})().catch(e=>{console.error(e);process.exitCode=1});
