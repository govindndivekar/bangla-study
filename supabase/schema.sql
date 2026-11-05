-- Bangla Study database setup. Paste this into the Supabase SQL Editor and run it once.
-- It is safe to run again. Only signed-in users can reach these tables, and only their own rows.

create table if not exists public.studies (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  changed_at timestamptz not null,
  deleted_at timestamptz,
  synced_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.words (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  root text not null,
  data jsonb not null,
  changed_at timestamptz not null,
  deleted_at timestamptz,
  synced_at timestamptz not null default now(),
  primary key (user_id, root)
);

create index if not exists studies_sync_idx on public.studies (user_id, synced_at);
create index if not exists words_sync_idx on public.words (user_id, synced_at);

-- Keeps the newest change when two devices edit the same row, and stamps the server's time for sync.
create or replace function public.keep_newest_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.changed_at < old.changed_at then
    return null;
  end if;
  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists keep_newest_change on public.studies;
create trigger keep_newest_change before insert or update on public.studies
  for each row execute function public.keep_newest_change();

drop trigger if exists keep_newest_change on public.words;
create trigger keep_newest_change before insert or update on public.words
  for each row execute function public.keep_newest_change();

revoke all on public.studies, public.words from anon;
grant select, insert, update on public.studies, public.words to authenticated;

alter table public.studies enable row level security;
alter table public.words enable row level security;

drop policy if exists "Read own studies" on public.studies;
create policy "Read own studies" on public.studies for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Add own studies" on public.studies;
create policy "Add own studies" on public.studies for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Change own studies" on public.studies;
create policy "Change own studies" on public.studies for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Read own words" on public.words;
create policy "Read own words" on public.words for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Add own words" on public.words;
create policy "Add own words" on public.words for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Change own words" on public.words;
create policy "Change own words" on public.words for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
