-- Ubik360Hub's own small database (a separate Supabase project, not Ouner's).
-- Not applied anywhere yet. Only the server uses it, with the secret key; RLS is on
-- with no policies, so the public keys can't read or write these tables.

create table if not exists public.hub_push_subscriptions (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  device text not null default '',
  created_at timestamptz not null default now()
);
alter table public.hub_push_subscriptions enable row level security;

-- Flags for mailboxes whose source can't keep one (jose@ouner.io).
create table if not exists public.hub_flags (
  mailbox text not null,
  uid text not null,
  created_at timestamptz not null default now(),
  primary key (mailbox, uid)
);
alter table public.hub_flags enable row level security;
