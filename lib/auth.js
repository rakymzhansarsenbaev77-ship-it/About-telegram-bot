// Пароли и вход покупателей

const { randomBytes, scrypt, timingSafeEqual, createHash } = require('crypto');
const { promisify } = require('util');
const db = require('./supabase');
const { HttpError } = require('./http');

const scryptAsync = promisify(scrypt);
const COOKIE = 'session';
const SESSION_SECONDS = 30 * 24 * 60 * 60; // 30 дней

// В базе лежит «соль:хеш», сам пароль не сохраняется нигде
async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await scryptAsync(password, salt, 64);
  return `${salt}:${key.toString('hex')}`;
}

async function checkPassword(password, stored) {
  const [salt, hex] = stored.split(':');
  const key = await scryptAsync(password, salt, 64);
  return timingSafeEqual(key, Buffer.from(hex, 'hex'));
}

// В базе хранится только хеш ключа входа: по содержимому базы войти нельзя
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

function readToken(req) {
  const match = String(req.headers.cookie || '').match(/(?:^|;\s*)session=([a-f0-9]{64})(?:;|$)/);
  return match ? match[1] : null;
}

// HttpOnly: скрипты на странице не видят cookie. SameSite: чужие сайты не могут ей воспользоваться
function setCookie(res, token, maxAge) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`);
}

async function createSession(res, userId) {
  const token = randomBytes(32).toString('hex');
  // Заодно убираем просроченные входы этого покупателя
  await db.request(
    `sessions?user_id=eq.${db.value(userId)}&expires_at=lt.${db.value(new Date().toISOString())}`,
    { method: 'DELETE' },
  );
  await db.request('sessions', {
    method: 'POST',
    body: {
      token_hash: hashToken(token),
      user_id: userId,
      expires_at: new Date(Date.now() + SESSION_SECONDS * 1000).toISOString(),
    },
    prefer: 'return=minimal',
  });
  setCookie(res, token, SESSION_SECONDS);
}

async function destroySession(req, res) {
  const token = readToken(req);
  if (token) {
    await db.request(`sessions?token_hash=eq.${hashToken(token)}`, { method: 'DELETE' });
  }
  setCookie(res, '', 0);
}

async function currentUser(req) {
  const token = readToken(req);
  if (!token) return null;
  const rows = await db.request(
    `sessions?token_hash=eq.${hashToken(token)}&expires_at=gt.${db.value(new Date().toISOString())}` +
      '&select=user:users(id,name,email,phone)',
  );
  return rows[0]?.user || null;
}

async function requireUser(req) {
  const user = await currentUser(req);
  if (!user) throw new HttpError(401, 'login_required');
  return user;
}

module.exports = { hashPassword, checkPassword, createSession, destroySession, currentUser, requireUser };
