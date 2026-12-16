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

## 5. Push alerts on the iPhone (optional)

1. Create a small Supabase project for the hub and run `supabase/migrations/20261216000000_hub_init.sql`.
   Set `HUB_SUPABASE_URL` and `HUB_SUPABASE_SECRET_KEY`. (It also stores flags for jose@ouner.io.)
2. `npx web-push generate-vapid-keys` → `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`.
3. After deploy: `HUB_URL=https://hub.ubik360.com node --env-file=.env.local scripts/setup-webhooks.mjs`
   and put the printed secrets in `HOSTINGER_WEBHOOK_SECRETS`.
4. On the iPhone: open the hub in Safari → Share → Add to Home Screen → open it from the
   Home Screen → menu → Turn on new-mail alerts.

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

## Aliases

Mail sent to an alias shows a "via alias@" tag: alerts@ and marketing@ (→ hello@360PS),
orders@ (→ support@360PS), admin@ (→ jose@ubik360). The list is in `src/lib/config.ts`.
A tag appears when the alias is in To or Cc; mail that reached an alias only by Bcc
carries no trace of it and shows no tag.
