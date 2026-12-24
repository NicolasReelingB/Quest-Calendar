-- Fresh setup for a public, link-accessible group planner.
-- Anyone with the link can read and change the party and availability.
create table if not exists public.quest_calendar_players (
  id text primary key,
  name text not null check (length(trim(name)) between 1 and 24),
  created_at timestamptz not null default now()
);
create unique index if not exists quest_calendar_players_name_ci
  on public.quest_calendar_players (lower(name));

create table if not exists public.quest_calendar_availability (
  player_id text not null references public.quest_calendar_players(id) on delete cascade,
  week_start date not null,
  day smallint not null check (day between 0 and 6),
  hour smallint not null check (hour between 8 and 23),
  primary key (player_id, week_start, day, hour)
);
create index if not exists quest_calendar_availability_week_idx
  on public.quest_calendar_availability (week_start, day, hour);

alter table public.quest_calendar_players enable row level security;
alter table public.quest_calendar_availability enable row level security;
drop policy if exists "Anyone can manage planner players" on public.quest_calendar_players;
create policy "Anyone can manage planner players"
  on public.quest_calendar_players for all to anon using (true) with check (true);
drop policy if exists "Anyone can manage planner availability" on public.quest_calendar_availability;
create policy "Anyone can manage planner availability"
  on public.quest_calendar_availability for all to anon using (true) with check (true);
grant select, insert, update, delete on public.quest_calendar_players to anon;
grant select, insert, update, delete on public.quest_calendar_availability to anon;
