-- Upgrade the existing quest_calendar_state JSON row to normalized tables.
-- Existing player IDs, names, weeks, and selected hours are copied in place.
begin;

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

do $$
begin
  if to_regclass('public.quest_calendar_state') is not null then
    insert into public.quest_calendar_players (id, name)
    select p->>'id', trim(p->>'name')
    from public.quest_calendar_state s
    cross join lateral jsonb_array_elements(coalesce(s.state->'players', '[]'::jsonb)) p
    where s.id = 1 and nullif(trim(p->>'id'), '') is not null and nullif(trim(p->>'name'), '') is not null
    on conflict (id) do nothing;

    insert into public.quest_calendar_availability (player_id, week_start, day, hour)
    select w.player_id, wk.week_start::date,
           split_part(slot.value, '-', 1)::smallint,
           split_part(slot.value, '-', 2)::smallint
    from public.quest_calendar_state s
    cross join lateral jsonb_each(coalesce(s.state->'weeks', '{}'::jsonb)) wk(week_start, players)
    cross join lateral jsonb_each(coalesce(wk.players, '{}'::jsonb)) w(player_id, selected_slots)
    cross join lateral jsonb_array_elements_text(coalesce(w.selected_slots, '[]'::jsonb)) slot(value)
    where s.id = 1
      and wk.week_start ~ '^\d{4}-\d{2}-\d{2}$'
      and slot.value ~ '^[0-6]-(?:[8-9]|1[0-9]|2[0-3])$'
      and exists (select 1 from public.quest_calendar_players p where p.id = w.player_id)
    on conflict (player_id, week_start, day, hour) do nothing;
  end if;
end $$;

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

commit;
