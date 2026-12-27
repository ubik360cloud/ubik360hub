-- Review only. Requires pg_cron already enabled on the Hub database.
-- Run in one migration transaction. No client policies or public RPC.
create table public.hub_trash_manifests (
  id uuid primary key,
  version integer not null check (version > 0),
  state text not null check (state in ('draft','review','approved','running','stopped','complete','retired')),
  expires bigint not null,
  payload text,
  item_refs jsonb not null check (jsonb_typeof(item_refs) = 'array' and jsonb_array_length(item_refs) between 1 and 1200),
  digest text not null,
  results jsonb not null check (jsonb_typeof(results) = 'array' and jsonb_array_length(results) = jsonb_array_length(item_refs)),
  created_at timestamptz not null default now(),
  check ((state = 'retired') = (payload is null))
);
alter table public.hub_trash_manifests enable row level security;
alter table public.hub_trash_manifests force row level security;
revoke all on public.hub_trash_manifests from public, anon, authenticated, service_role;
grant select, insert, update on public.hub_trash_manifests to service_role;

-- Versioned updates serialize slices within a plan. Only one plan can hold
-- execution permission across the Hub, even on different server instances.
create unique index hub_one_active_trash_plan on public.hub_trash_manifests ((1))
  where state in ('approved','running');

-- The job owner must have BYPASSRLS and the necessary table privileges.
-- Keep results + keyed references for any potentially attempted provider call.
select cron.schedule('hub-trash-retention-v1', '*/5 * * * *', $job$
  delete from public.hub_trash_manifests
   where expires <= extract(epoch from now()) * 1000
     and state in ('draft','review','approved')
     and results <@ '["pending"]'::jsonb;

  update public.hub_trash_manifests
     set state = 'stopped', version = version + 1
   where state in ('approved','running')
     and expires + 600000 <= extract(epoch from now()) * 1000;

  update public.hub_trash_manifests
     set payload = null, state = 'retired', version = version + 1
   where state in ('stopped','complete')
     and expires + 604800000 <= extract(epoch from now()) * 1000;
$job$);
