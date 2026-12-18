# Ubik360Hub setup

The hub is a Next.js app meant for Vercel at `hub.ubik360.com`. Nothing here is live
until each step below is done. Every value goes in Vercel's environment variables, never
in the repository (`.env.example` lists the names).

## 1. Hostinger Mail API tokens (one per mail order)

In hPanel → Emails → the domain → Mail API, create a token named `Ubik360Hub` that covers
only the listed mailboxes. Each token is shown once; paste it straight into Vercel.

| Variable | Mail order | Mailboxes |
| --- | --- | --- |
| `HOSTINGER_MAIL_TOKEN_360PRINTSTUDIO` | 360printstudio.com | hello@, support@ |
| `HOSTINGER_MAIL_TOKEN_UBIK360` | ubik360.com | jose@, ouner@ |
| `HOSTINGER_MAIL_TOKEN_GO360` | go.360printstudio.com | manny@ |

A token can read and send for its mailboxes. Revoking it in hPanel cuts the hub off at once.

## 2. Sign-in

- `openssl rand -base64 48` → `HUB_SESSION_SECRET`
- Sign-in is a code emailed to `HUB_OWNER_EMAIL` (default jose@ubik360.com), sent from
  the `HUB_LOGIN_MAILBOX` mailbox. Nobody needs to know or share a password.
- Optional password as well: `npm run hash-password` → `HUB_PASSWORD_HASH`

The hub is private: every response carries `X-Robots-Tag: noindex, nofollow`, every
page has a robots meta tag, and `/robots.txt` disallows everything.

## 3. jose@ouner.io

That address doesn't live on Hostinger: Cloudflare Email Routing delivers it into the
Ouner app's database. The hub reads those rows (`mail_threads` / `mail_messages`, only
where `mailbox = 'jose@ouner.io'`) and replies through Resend, like Ouner's team area.
Ouner itself doesn't change.

- `OUNER_SUPABASE_URL`, `OUNER_SUPABASE_SECRET_KEY` (Ouner's server key)
- `RESEND_API_KEY` (the one Ouner already uses)

## 4. Write with AI

`EMAIL_UBIK360HUB_ANTHROPIC_KEY` (or `ANTHROPIC_API_KEY`). The hub calls Claude Haiku 5.5 (`claude-haiku-5-5`) from the server only.

## 5. New-mail alerts on the iPhone

1. In Vercel: the ubik360hub project → Storage → Create → Blob, access **Private**, and connect it
   to the project. Vercel adds `BLOB_READ_WRITE_TOKEN` by itself. Redeploy.
2. On the iPhone: open the hub in Safari → Share → Add to Home Screen → open it from the
   Home Screen icon → menu → **Turn on new-mail alerts** → Allow.

Turning alerts on does the rest: the hub makes its own push key pair (kept in the private Blob
store), saves the phone, creates one Hostinger "message.received" webhook per tracked mailbox
with the Mail API keys it already has, and sends a test alert. The webhook URL carries a key
signed with `HUB_SESSION_SECRET`, so no webhook secret has to be copied anywhere.

Optional: set `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` to use your own key pair,
or `HUB_SUPABASE_URL` / `HUB_SUPABASE_SECRET_KEY` to keep phones in the hub database instead.
jose@ouner.io has no alerts yet (it isn't on Hostinger).

Without push, the hub refreshes when it's opened and every two minutes while open.

## 6. Domain

Add `hub.ubik360.com` to the Vercel project, then a CNAME record at Hostinger DNS:
`hub` → `cname.vercel-dns.com` (Vercel shows the exact value).

## 7. Read API for Claude

`openssl rand -base64 48` → `HUB_AGENT_TOKEN`. Read-only endpoints, bearer token:

- `GET /api/agent/v1/mailboxes`
- `GET /api/agent/v1/messages?mailbox=hello-360&since=2026-12-01&unread=1&q=…`
- `GET /api/agent/v1/messages/{id}` (text of one message; doesn't mark it read)

Nothing under `/api/agent` can send, move, flag or delete.

## 8. Claude connector (read and reply from Claude)

`https://hub.ubik360.com/api/mcp` is an MCP server that Claude can add as a custom connector.
No secret is copied anywhere: Claude signs in through the hub's own sign-in (code to your
mailbox), you press **Allow**, and the hub gives Claude its own short-lived access token.
The Mail API tokens never leave the server.

To connect: Claude → Settings → Connectors → Add custom connector → URL
`https://hub.ubik360.com/api/mcp` → Connect → sign in to the hub → Allow.

Tools: `list_mailboxes`, `search_messages`, `read_message` (leaves unread mail unread),
`download_attachment` (one attached file up to 4 MB, as base64; CSV and text also readable),
`reply_to_message` (same conversation, from the mailbox it came to), `send_message`,
`list_folders`, `create_folder`, `move_messages` (into any folder of the same mailbox),
`mark_messages` (read, unread, flagged) and `delete_messages`. Deleting moves mail to Trash;
`permanent` deletes for good only mail that is already in Trash. jose@ouner.io has only Inbox
and Archive, so there it can't make folders and deleting archives. 360 Print Studio mail goes out as Manny
Torres, and the hub refuses a message from those mailboxes that carries Jose's real name.

- Only Claude's callback addresses can sign in (`HUB_MCP_REDIRECT_URIS` adds more).
- Access tokens last an hour; Claude renews them for up to 90 days of no use.
- To cut Claude off at once: set `HUB_MCP_OFF=1`, or set/change `HUB_MCP_SECRET`
  (tokens are signed with it, or with a key derived from `HUB_SESSION_SECRET`), and redeploy.

## Aliases

Mail sent to an alias shows a "via alias@" tag: alerts@ and marketing@ (→ hello@360PS),
orders@ (→ support@360PS), admin@ (→ jose@ubik360). The list is in `src/lib/config.ts`.
A tag appears when the alias is in To or Cc; mail that reached an alias only by Bcc
carries no trace of it and shows no tag.
