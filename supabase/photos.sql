-- Фотографии для 6 тестовых товаров. Выполнить один раз в Supabase → SQL Editor.
-- Меняет только товары, у которых фото ещё нет.

update public.products as p
set image_url = v.image_url
from (values
  ('Эспрессо-смесь «Утро», 250 г', 'images/espresso.jpg'),
  ('Эфиопия Иргачеффе, 250 г',     'images/ethiopia.jpg'),
  ('Колумбия Супремо, 250 г',      'images/colombia.jpg'),
  ('Бразилия Сантос, 1 кг',        'images/brazil.jpg'),
  ('Дрип-пакеты, 10 шт',           'images/drip.jpg'),
  ('Френч-пресс, 600 мл',          'images/french-press.jpg')
) as v(name, image_url)
where p.name = v.name and p.image_url = '';
