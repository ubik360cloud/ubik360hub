const assert = require("node:assert/strict");
const fixture = require("./agent-fixture.cjs");
const { date, from } = fixture;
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
  assert.equal(fixture.writes,0);
  assert.equal(await outcome(batch),"moved");
  assert.equal(fixture.folder,"Deleted");
  assert.equal(await outcome(batch),"unavailable_relist");
  assert.equal(fixture.writes,1);
  assert.equal(await outcome({action:"restore",dryRun:false,items:[{...item,id:"demo:Deleted:2",folder:fixture.folder}]}),"moved");
  assert.equal(fixture.folder,"INBOX");
  assert.equal(fixture.writes,2);
  const archive = { ...batch, action:"archive", before:"2026-11-24" };
  for (const before of [undefined,"2026-11-25","2026-02-30"]) {
    assert.equal((await post({...archive,before})).status,400);
  }
  fixture.from = item.from = "shipnotify@sinalite.com";
  assert.equal(await outcome(batch),"protected");
  assert.equal(await outcome({...archive,dryRun:true}),"eligible");
  fixture.date = item.date = "2026-11-24T05:00:00Z";
  assert.equal(await outcome(archive),"outside_cutoff");
  fixture.date = item.date = "2026-11-24T04:59:59Z";
  for (const source of ["Deleted","Spam","Archive","Sent","Drafts"]) {
    assert.equal(await outcome({...archive,items:[{...item,id:"demo:"+source+":1",folder:source}]}),"folder_mismatch");
  }
  assert.equal(fixture.writes,2);
  assert.equal(await outcome(archive),"moved");
  assert.equal(fixture.folder,"Archive");
  assert.equal(await outcome(archive),"unavailable_relist");
  assert.equal(await outcome({action:"unarchive",dryRun:false,items:[{...item,id:"demo:Archive:3",folder:fixture.folder}]}),"moved");
  assert.equal(fixture.folder,"INBOX");
  assert.equal(fixture.writes,4);
  console.log("Agent route checks passed");
})().catch(e => {console.error(e); process.exitCode=1;});
