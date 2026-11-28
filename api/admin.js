// Серверная функция Vercel: POST /api/admin
// Отдаёт и изменяет заявки только тому, кто знает пароль из ADMIN_PASSWORD.

const { createHash, timingSafeEqual } = require('crypto');
const db = require('../lib/supabase');

const STATUSES = ['new', 'progress', 'done'];
const MAX_ATTEMPTS = 10; // неверных паролей с одного адреса за 15 минут
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Коды ошибок «нет таблицы или функции» и «нет прав»
const SETUP_ERRORS = ['PGRST202', 'PGRST205', '42P01', '42501'];

const hash = (value) => createHash('sha256').update(value).digest();

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const fail = (code, error) => res.status(code).json({ ok: false, error });

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return fail(405, 'method_not_allowed');
  }

  let body;
  try {
    body = req.body;
  } catch {
    return fail(400, 'invalid_data');
  }

  // Без пароля в настройках админка закрыта для всех
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < 8) return fail(500, 'no_password');
  if (!db.isConfigured()) return fail(500, 'no_database');

  try {
    // Защита от подбора пароля
    const ip = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
    if ((await db.registerLoginAttempt(ip)) > MAX_ATTEMPTS) return fail(429, 'too_many_attempts');

    const given = typeof body?.password === 'string' ? body.password : '';
    if (!timingSafeEqual(hash(given), hash(password))) return fail(401, 'wrong_password');
    await db.resetLoginAttempts(ip);

    const { action, id, status } = body;

    if (action === 'list') {
      return res.status(200).json({ ok: true, requests: await db.listLeads() });
    }

    if (typeof id !== 'string' || !UUID.test(id)) return fail(400, 'invalid_data');

    if (action === 'status' && STATUSES.includes(status)) {
      if (!(await db.setLeadStatus(id, status))) return fail(404, 'not_found');
      return res.status(200).json({ ok: true });
    }

    if (action === 'delete') {
      await db.deleteLead(id);
      return res.status(200).json({ ok: true });
    }

    return fail(400, 'invalid_data');
  } catch (error) {
    console.error('Ошибка админки:', error.message);
    return fail(502, SETUP_ERRORS.includes(error.code) ? 'no_tables' : 'database_error');
  }
};
