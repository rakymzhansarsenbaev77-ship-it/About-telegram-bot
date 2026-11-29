// POST /api/admin — заказы, товары и покупатели. Только с паролем из ADMIN_PASSWORD

const { createHash, timingSafeEqual } = require('crypto');
const db = require('../lib/supabase');
const { endpoint, HttpError } = require('../lib/http');
const { clientIp, limit, resetLimit } = require('../lib/limit');
const { productFields } = require('../lib/products');
const { createResetToken } = require('../lib/auth');

const STATUSES = ['new', 'progress', 'shipped', 'done', 'cancelled'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const hash = (value) => createHash('sha256').update(value).digest();

// Добавляет товар (без id) или меняет существующий
async function saveProduct(id, input) {
  const fields = productFields(input, id !== null);
  if (!fields) throw new HttpError(400, 'invalid_data');

  let rows;
  try {
    rows = await db.request(id === null ? 'products' : `products?id=eq.${id}`, {
      method: id === null ? 'POST' : 'PATCH',
      body: fields,
      prefer: 'return=representation',
    });
  } catch (error) {
    if (error.code === '23505') throw new HttpError(409, 'name_taken');
    throw error;
  }
  if (!rows.length) throw new HttpError(404, 'not_found');
  return {};
}

module.exports = endpoint('POST', async (body, req) => {
  // Без пароля в настройках админка закрыта для всех
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < 8) throw new HttpError(500, 'no_password');

  // Защита от подбора пароля: 10 попыток с одного адреса за 15 минут
  const ip = clientIp(req);
  await limit(ip, 10);
  const given = typeof body.password === 'string' ? body.password : '';
  if (!timingSafeEqual(hash(given), hash(password))) throw new HttpError(401, 'wrong_password');
  await resetLimit(ip);

  if (body.action === 'list') {
    return {
      orders: await db.request('orders?select=*,user:users(name,email)&order=created_at.desc&limit=500'),
    };
  }

  if (body.action === 'status' && Number.isInteger(body.id) && STATUSES.includes(body.status)) {
    const rows = await db.request(`orders?id=eq.${body.id}`, {
      method: 'PATCH',
      body: { status: body.status },
      prefer: 'return=representation',
    });
    if (!rows.length) throw new HttpError(404, 'not_found');
    return {};
  }

  if (body.action === 'products') {
    return { products: await db.request('products?select=*&order=id') };
  }
  if (body.action === 'product_create') return saveProduct(null, body.product);
  if (body.action === 'product_update' && Number.isInteger(body.id)) {
    return saveProduct(body.id, body.product);
  }

  if (body.action === 'users') {
    // Хеш пароля не выбираем: админке он не нужен
    return {
      users: await db.request('users?select=id,name,email,phone,created_at&order=created_at.desc&limit=500'),
    };
  }

  if (body.action === 'reset_link' && UUID.test(String(body.user_id))) {
    const [user] = await db.request(`users?id=eq.${body.user_id}&select=id`);
    if (!user) throw new HttpError(404, 'not_found');
    return { token: await createResetToken(user.id) };
  }

  throw new HttpError(400, 'invalid_data');
});
