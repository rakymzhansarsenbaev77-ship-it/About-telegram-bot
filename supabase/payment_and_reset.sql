-- Демо-оплата и восстановление пароля.
-- Выполнить один раз в Supabase → SQL Editor (после shop.sql).

-- Когда заказ оплачен. Пусто — не оплачен
alter table public.orders add column if not exists paid_at timestamptz;

-- Одноразовые ссылки для нового пароля. Хранится только хеш ключа из ссылки
create table if not exists public.password_resets (
  token_hash  text primary key,
  user_id     uuid not null references public.users (id) on delete cascade,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

create index if not exists password_resets_user_idx on public.password_resets (user_id);

alter table public.password_resets enable row level security;
revoke all on table public.password_resets from anon, authenticated;
grant select, insert, update, delete on table public.password_resets to service_role;
