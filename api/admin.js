// POST /api/admin — все заказы и их статусы. Только с паролем из ADMIN_PASSWORD

const { createHash, timingSafeEqual } = require('crypto');
const db = require('../lib/supabase');
const { endpoint, HttpError } = require('../lib/http');
const { clientIp, limit, resetLimit } = require('../lib/limit');

const STATUSES = ['new', 'progress', 'shipped', 'done', 'cancelled'];

const hash = (value) => createHash('sha256').update(value).digest();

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

  throw new HttpError(400, 'invalid_data');
});
