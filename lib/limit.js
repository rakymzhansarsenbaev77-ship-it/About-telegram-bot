// Ограничение числа попыток за 15 минут (функция из supabase/login_attempts.sql)

const db = require('./supabase');
const { HttpError } = require('./http');

const clientIp = (req) => String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();

async function limit(key, max) {
  const attempts = await db.request('rpc/register_login_attempt', {
    method: 'POST',
    body: { client_ip: key },
  });
  if (attempts > max) throw new HttpError(429, 'too_many_attempts');
}

function resetLimit(key) {
  return db.request(`login_attempts?ip=eq.${db.value(key)}`, { method: 'DELETE' });
}

module.exports = { clientIp, limit, resetLimit };
