// Creates one "message.received" webhook per tracked Hostinger mailbox, pointing at the hub.
// Run once after deploy, with the Mail API tokens in the environment:
//   HUB_URL=https://hub.ubik360.com node --env-file=.env.local scripts/setup-webhooks.mjs
// It prints the secrets; put them, comma-separated, in HOSTINGER_WEBHOOK_SECRETS.
const BASE = "https://api.mail.hostinger.com/api/v1";
const hub = process.env.HUB_URL;
if (!hub?.startsWith("https://")) throw new Error("Set HUB_URL to the hub's https address.");

const TRACKED = {
  HOSTINGER_MAIL_TOKEN_360PRINTSTUDIO: ["hello@360printstudio.com", "support@360printstudio.com"],
  HOSTINGER_MAIL_TOKEN_UBIK360: ["jose@ubik360.com", "ouner@ubik360.com"],
  HOSTINGER_MAIL_TOKEN_GO360: ["manny@go.360printstudio.com"],
};

const secrets = [];
for (const [env, addresses] of Object.entries(TRACKED)) {
  const token = process.env[env];
  if (!token) {
    console.log(`skip ${env} (not set)`);
    continue;
  }
  const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" };
  const me = await (await fetch(`${BASE}/me`, { headers: h })).json();
  for (const address of addresses) {
    const box = me.data.mailboxes.find((m) => m.address.toLowerCase() === address);
    if (!box) {
      console.log(`! ${address}: not covered by ${env}`);
      continue;
    }
    const url = `${hub}/api/hooks/hostinger`;
    const existing = await (await fetch(`${BASE}/mailboxes/${box.resourceId}/webhooks`, { headers: h })).json();
    if ((existing.data ?? []).some((w) => w.url === url)) {
      console.log(`= ${address}: webhook already there`);
      continue;
    }
    const res = await fetch(`${BASE}/mailboxes/${box.resourceId}/webhooks`, {
      method: "POST",
      headers: h,
      body: JSON.stringify({
        name: "Ubik360Hub new mail",
        description: "Push alert to the hub when mail arrives",
        events: ["message.received"],
        status: "active",
        url,
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      console.log(`! ${address}: ${body.error ?? res.status}`);
      continue;
    }
    secrets.push(body.data.secret);
    console.log(`+ ${address}: webhook created`);
  }
}
if (secrets.length) console.log(`\nHOSTINGER_WEBHOOK_SECRETS=${secrets.join(",")}`);
