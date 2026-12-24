-- Run this in the Supabase SQL Editor for a public, link-accessible group planner.
create table if not exists public.quest_calendar_state (
  id integer primary key check (id = 1),
  state jsonb not null default '{"players":[],"weeks":{}}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.quest_calendar_state (id, state)
values (1, '{"players":[],"weeks":{}}'::jsonb)
on conflict (id) do nothing;

alter table public.quest_calendar_state enable row level security;
drop policy if exists "Anyone can read the group planner" on public.quest_calendar_state;
drop policy if exists "Anyone can update the group planner" on public.quest_calendar_state;
create policy "Anyone can read the group planner"
  on public.quest_calendar_state for select to anon using (id = 1);
create policy "Anyone can update the group planner"
  on public.quest_calendar_state for update to anon using (id = 1) with check (id = 1);
grant select, update on public.quest_calendar_state to anon;
