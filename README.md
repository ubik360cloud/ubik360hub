# Ubik360Hub

Jose Villegas' private hub on the ubik360.com domain. First tab: **Mail**, one inbox for
the Ubik360, 360 Print Studio and Ouner mailboxes.

- Unified inbox, newest first, with a filter per mailbox, Unread and Flagged, and search
- Read, reply, reply all, forward, archive, trash, flag, mark unread
- Download attachments; attach files when writing (up to 4 MB in total for now)
- "via alias@" tag on mail that came in through an alias
- **Write with AI** (Claude Haiku 5.5) drafts or improves a message; nothing sends until you tap Send
- Installs on the iPhone Home Screen, with optional new-mail alerts
- A bearer API for mail reads and [guarded cleanup](docs/agent-cleanup.md) under `/api/agent/v1`

Stack: Next.js 16, Tailwind 4, Hostinger Mail API, Vercel. Setup: [docs/SETUP.md](docs/SETUP.md).

```
npm install
cp .env.example .env.local   # fill in what you have
npm run dev
```
