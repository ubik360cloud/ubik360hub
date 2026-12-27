-- Review separately before deploying. Server service role only.
create table public.hub_trash_manifests (
  id uuid primary key,
  version integer not null check (version > 0),
  state text not null check (state in ('draft','review','approved','running','stopped','complete')),
  expires bigint not null,
  entries jsonb not null check (jsonb_array_length(entries) between 1 and 1200),
  digest text not null,
  results jsonb not null check (jsonb_array_length(results) = jsonb_array_length(entries)),
  created_at timestamptz not null default now()
);
alter table public.hub_trash_manifests enable row level security;
revoke all on public.hub_trash_manifests from anon, authenticated;
