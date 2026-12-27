const assert = require("node:assert/strict");
const { hostinger, folders, mocks, date, from } = require("./agent-fixture.cjs");
process.env.HUB_SESSION_SECRET = "synthetic-only".repeat(4);
const records = new Map();
let owner = false, deleted = 0, changed = false, fail = false, rejectClaim = false;
mocks["./auth"] = { isSignedIn: async () => owner };
mocks["./config"].MAILBOXES.push({key:"second",address:"second@example.org",source:{kind:"hostinger",tokenEnv:"FIXTURE"}});
mocks["./hostinger"].mailboxIdsFor = async () => new Map([["demo@example.org","test"],["second@example.org","test2"]]);
mocks["./hub-db"] = { hubDb: () => ({ from: () => {
  const filters = {};
  let patch, insert;
  return {
    select() {return this;},
    eq(k,v) {filters[k]=v;return this;},
    update(v) {patch=v;return this;},
    insert(v) {insert=v;return this;},
    async single() {
      const original = records.get(filters.id);
      if (rejectClaim && patch?.state === "running") return {error:true};
      if (!insert && (!original || Object.keys(filters).some(k=>original[k]!==filters[k]))) return {error:true};
      const data = insert || {...original,...patch};
      records.set(data.id,structuredClone(data));
      return {data:structuredClone(data)};
    }
  };
} }) };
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
const call = (body, handler = agent, auth = true, origin="https://example.org") =>
  handler(new Request("https://example.org/api", {
    method:"POST", headers:{origin,host:"example.org",authorization:auth?"Bearer synthetic":""},
    body:JSON.stringify(body),
  }));
const item = {id:"demo:INBOX.Trash:1", mailbox:"demo", folder:"INBOX.Trash", from, date, size:123};
const preview = {action:"preview",items:[item]};
const ref = ({id,version,digest}, action) => ({id,version,digest,action});
const status = async id => (await call({action:"status",id})).json();
async function prepare(items) {
  const draft = await (await call({action:"preview",items})).json();
  const plan = await (await call(ref(draft,"seal"))).json();
  const request = {id:plan.id,digest:plan.digest,confirm:"PERMANENTLY DELETE THIS PLAN"};
  owner=false;
  assert.equal((await call(request,approve)).status,401);
  owner=true;
  assert.equal((await call(request,approve,true,"https://other.example")).status,403);
  assert.equal((await call({...request,digest:"wrong"},approve)).status,409);
  assert.equal((await call(ref(plan,"execute"))).status,409);
  assert.equal((await call(request,approve)).status,204);
  assert.equal((await call(request,approve)).status,409);
  return {...ref(await status(plan.id),"execute"),key:plan.key};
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
  assert.equal((await call({...req,digest:"wrong"})).status,409);
  assert.equal((await call({...req,items:[item]})).status,409);
  const now = Date.now;
  Date.now = () => now()+7200000;
  assert.equal((await call(req)).status,409);
  Date.now = now;
  rejectClaim=true;
  assert.equal((await call(req)).status,409);
  rejectClaim=false;
  changed=true;
  assert.deepEqual((await (await call(req)).json()).results,["unverified","pending"]);
  changed=false;
  assert.equal(deleted,0);
  const draft = await (await call(preview)).json();
  const stored = records.get(draft.id);
  assert.equal(stored.entries, undefined);
  assert.equal(stored.item_refs.length, 1);
  for (const privateValue of [item.id,item.from,item.date,"INBOX.Trash","demo@example.org"])
    assert.equal(JSON.stringify(stored).includes(privateValue),false);
  const payload = stored.payload;
  stored.payload = null;
  assert.equal((await call({action:"status",id:draft.id})).status,409);
  stored.payload = records.get(req.id).payload;
  assert.equal((await call({action:"status",id:draft.id})).status,409);
  stored.payload = payload;
  const append = {action:"preview",id:draft.id,version:draft.version,items:Array.from({length:5},(_,i)=>({
    ...item,mailbox:"second",id:"second:INBOX.Trash:"+(i+1)
  }))};
  const full = await (await call(append)).json();
  assert.equal(full.count,6);
  assert.equal((await call(append)).status,409);
  const plan = await (await call(ref(full,"seal"))).json();
  assert.equal((await call({id:plan.id,digest:plan.digest,confirm:"PERMANENTLY DELETE THIS PLAN"},approve)).status,204);
  const exec = {...ref(await status(plan.id),"execute"),key:plan.key};
  assert.equal((await call({...exec,key:"wrong"})).status,409);
  assert.equal((await status(plan.id)).key,undefined);
  const race = await Promise.all([call(exec),call(exec)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal(deleted,5);
  const next = await status(plan.id);
  assert.equal(next.results[5],"pending");
  assert.equal((await call({...ref(next,"execute"),key:plan.key})).status,200);
  assert.equal((await status(plan.id)).state,"complete");
  assert.equal(deleted,6);
  fail=true;
  const uncertain = await prepare([item,second]);
  assert.deepEqual((await (await call(uncertain)).json()).results,["unknown_relist","pending"]);
  assert.equal((await call(uncertain)).status,409);
  assert.equal((await call({...ref(await status(uncertain.id),"execute"),key:uncertain.key})).status,409);
  assert.equal(deleted,7);
  console.log("Trash manifest checks passed");
})().catch(e=>{console.error(e);process.exitCode=1});

// Render the real phone review component against synthetic data.
require.extensions[".tsx"] = (mod,file) => mod._compile(require("typescript").transpileModule(
  require("node:fs").readFileSync(file,"utf8"), {compilerOptions:{module:1,jsx:4,target:9}}).outputText,file);
const Review = require("../src/app/trash-review/[id]/review.tsx").default;
const rows = Array.from({length:979},(_,i)=>({address:"box"+i%5+"@example.org",subject:"<script>test</script>",from,date,size:123}));
const html = require("react-dom/server").renderToStaticMarkup(require("react").createElement(Review,{
  id:"private-ref",digest:"private-digest",expires:Date.now()+1000,rows,
}));
assert.match(html,/979 messages/);
assert.equal(html.match(/<details/g).length,5);
assert.match(html,/disabled/);
assert.doesNotMatch(html,/private-ref|private-digest|<script>/);
