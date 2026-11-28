-- Защита пароля админки от подбора. Выполнить один раз в Supabase → SQL Editor.

create table if not exists public.login_attempts (
  ip            text primary key,
  attempts      integer not null default 0,
  window_start  timestamptz not null default now()
);

alter table public.login_attempts enable row level security;
revoke all on table public.login_attempts from anon, authenticated;
grant select, insert, update, delete on table public.login_attempts to service_role;

-- Засчитывает попытку входа и возвращает их число за последние 15 минут
create or replace function public.register_login_attempt(client_ip text)
returns integer
language sql
set search_path = ''
as $$
  insert into public.login_attempts as a (ip, attempts)
  values (client_ip, 1)
  on conflict (ip) do update set
    attempts = case when a.window_start < now() - interval '15 minutes'
                    then 1 else a.attempts + 1 end,
    window_start = case when a.window_start < now() - interval '15 minutes'
                        then now() else a.window_start end
  returning a.attempts;
$$;

revoke execute on function public.register_login_attempt(text) from public, anon, authenticated;
grant execute on function public.register_login_attempt(text) to service_role;
