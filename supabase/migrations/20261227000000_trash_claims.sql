-- One atomic claim per preview, including partial or uncertain executions.
create table public.hub_trash_claims (
  digest text primary key,
  claimed_at timestamptz not null default now()
);
alter table public.hub_trash_claims enable row level security;
revoke all on public.hub_trash_claims from anon, authenticated;
