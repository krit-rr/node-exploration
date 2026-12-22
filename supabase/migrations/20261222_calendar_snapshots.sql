-- The meetings ahead, as the prep view last read them from the connected
-- calendar: one row per owner with the next two weeks of meetings and the
-- reader's time zone. The Monday digest runs under the cron secret with
-- no provider token, so it lists the week's meetings from here. Same
-- access model as contacts: RLS on, no policies, service-role only.
-- Without it the prep view still works and the digest simply has no
-- meetings section.
create table if not exists public.calendar_snapshots (
  owner_email text primary key,
  meetings jsonb not null default '[]'::jsonb,
  time_zone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.calendar_snapshots enable row level security;
