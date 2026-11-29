-- Интернет-магазин кофе. Выполнить один раз в Supabase → SQL Editor.
-- Перед этим должен быть выполнен login_attempts.sql (защита паролей от подбора).
-- После этого выполните payment_and_reset.sql (оплата и восстановление пароля).

-- 1. Регистрация: покупатели. Пароль хранится только в виде хеша
create table public.users (
  id             uuid primary key default gen_random_uuid(),
  email          text not null unique check (char_length(email) <= 254 and email = lower(email)),
  name           text not null check (char_length(name) between 1 and 100),
  phone          text not null check (char_length(phone) between 10 and 20),
  password_hash  text not null,
  created_at     timestamptz not null default now()
);

-- 2. Авторизация: кто сейчас вошёл
create table public.sessions (
  token_hash  text primary key,
  user_id     uuid not null references public.users (id) on delete cascade,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

-- 5. Каталог товаров. Цена в тенге
create table public.products (
  id           bigint generated always as identity primary key,
  name         text not null unique,
  description  text not null default '',
  price        integer not null check (price > 0),
  image_url    text not null default '',
  in_stock     boolean not null default true,
  created_at   timestamptz not null default now()
);

-- 3. Корзина
create table public.cart_items (
  user_id     uuid not null references public.users (id) on delete cascade,
  product_id  bigint not null references public.products (id) on delete cascade,
  quantity    integer not null check (quantity between 1 and 99),
  created_at  timestamptz not null default now(),
  primary key (user_id, product_id)
);

-- 4. Заказы. Состав и цены сохраняются на момент покупки
create table public.orders (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.users (id),
  items       jsonb not null,
  total       integer not null check (total > 0),
  phone       text not null check (char_length(phone) between 10 and 20),
  address     text not null check (char_length(address) between 5 and 300),
  status      text not null default 'new'
              check (status in ('new', 'progress', 'shipped', 'done', 'cancelled')),
  created_at  timestamptz not null default now()
);

create index sessions_user_idx on public.sessions (user_id);
create index orders_user_idx on public.orders (user_id, created_at desc);

-- Row Level Security: политик нет, поэтому работать с таблицами может только сервер
alter table public.users      enable row level security;
alter table public.sessions   enable row level security;
alter table public.products   enable row level security;
alter table public.cart_items enable row level security;
alter table public.orders     enable row level security;

revoke all on table public.users, public.sessions, public.products,
  public.cart_items, public.orders from anon, authenticated;
grant select, insert, update, delete on table public.users, public.sessions, public.products,
  public.cart_items, public.orders to service_role;

-- Оформление заказа одной операцией: корзина превращается в заказ.
-- Любая ошибка отменяет всё, и корзина остаётся на месте
create function public.create_order(
  p_user_id uuid,
  p_phone text,
  p_address text,
  p_expected_total integer
)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_items       jsonb;
  v_total       bigint;
  v_unavailable boolean;
  v_order_id    bigint;
begin
  -- Повторный клик увидит корзину уже пустой и второй заказ не создаст
  with removed as (
    delete from public.cart_items
    where user_id = p_user_id
    returning product_id, quantity, created_at
  )
  select
    jsonb_agg(
      jsonb_build_object('product_id', p.id, 'name', p.name, 'price', p.price, 'quantity', r.quantity)
      order by r.created_at
    ),
    sum(p.price * r.quantity),
    bool_or(not p.in_stock)
  into v_items, v_total, v_unavailable
  from removed r
  join public.products p on p.id = r.product_id;

  if v_items is null then raise exception 'cart_empty'; end if;
  if v_unavailable then raise exception 'unavailable'; end if;
  -- Покупатель должен заплатить ровно ту сумму, которую видел
  if v_total <> p_expected_total then raise exception 'cart_changed'; end if;

  insert into public.orders (user_id, items, total, phone, address)
  values (p_user_id, v_items, v_total, p_phone, p_address)
  returning id into v_order_id;

  return v_order_id;
end;
$$;

revoke execute on function public.create_order(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.create_order(uuid, text, text, integer) to service_role;

-- Тестовые товары. Названия и цены можно менять в Table Editor
insert into public.products (name, description, price, image_url) values
  ('Эспрессо-смесь «Утро», 250 г', 'Плотный вкус с нотами шоколада и ореха', 4500, 'images/espresso.jpg'),
  ('Эфиопия Иргачеффе, 250 г',     'Яркая арабика: цитрус и жасмин', 6200, 'images/ethiopia.jpg'),
  ('Колумбия Супремо, 250 г',      'Мягкий кофе с карамельной сладостью', 5400, 'images/colombia.jpg'),
  ('Бразилия Сантос, 1 кг',        'Большая пачка на каждый день, низкая кислотность', 14900, 'images/brazil.jpg'),
  ('Дрип-пакеты, 10 шт',           'Свежий кофе в дороге: нужна только кружка и вода', 3900, 'images/drip.jpg'),
  ('Френч-пресс, 600 мл',          'Простой способ заварить кофе дома', 7500, 'images/french-press.jpg');
