// POST /api/auth — регистрация, вход, выход, новый пароль и «кто я»

const db = require('../lib/supabase');
const { endpoint, HttpError } = require('../lib/http');
const { clientIp, limit, resetLimit } = require('../lib/limit');
const { text, between, looksLikePhone, looksLikeEmail } = require('../lib/validate');
const auth = require('../lib/auth');

const publicUser = ({ id, name, email, phone }) => ({ id, name, email, phone });

const validPassword = (password) => typeof password === 'string' && between(password, 8, 128);

async function register(body, req, res) {
  const name = text(body.name);
  const email = text(body.email).toLowerCase();
  const phone = text(body.phone);

  // hp_field — скрытое поле: люди его не видят, а простые спам-боты заполняют
  if (
    text(body.hp_field) ||
    !between(name, 1, 100) ||
    !looksLikeEmail(email) ||
    !looksLikePhone(phone) ||
    !validPassword(body.password)
  ) {
    throw new HttpError(400, 'invalid_data');
  }

  await limit(`register:${clientIp(req)}`, 5);

  let rows;
  try {
    rows = await db.request('users', {
      method: 'POST',
      body: { name, email, phone, password_hash: await auth.hashPassword(body.password) },
      prefer: 'return=representation',
    });
  } catch (error) {
    if (error.code === '23505') throw new HttpError(409, 'email_taken');
    throw error;
  }

  await auth.createSession(res, rows[0].id);
  return { user: publicUser(rows[0]) };
}

async function login(body, req, res) {
  const email = text(body.email).toLowerCase();
  if (!looksLikeEmail(email) || !validPassword(body.password)) {
    throw new HttpError(401, 'wrong_credentials');
  }

  // Подбор пароля: 10 попыток на один email и 50 на один адрес за 15 минут
  const ip = clientIp(req);
  const key = `login:${ip}:${email}`;
  await limit(`login-ip:${ip}`, 50);
  await limit(key, 10);

  const [user] = await db.request(`users?email=eq.${db.value(email)}&select=*`);
  if (!user || !(await auth.checkPassword(body.password, user.password_hash))) {
    throw new HttpError(401, 'wrong_credentials');
  }

  await resetLimit(key);
  await auth.createSession(res, user.id);
  return { user: publicUser(user) };
}

// Новый пароль по одноразовой ссылке, которую выдаёт администратор
async function reset(body, req, res) {
  const token = text(body.token);
  if (!/^[a-f0-9]{64}$/.test(token)) throw new HttpError(400, 'reset_invalid');
  if (!validPassword(body.password)) throw new HttpError(400, 'invalid_data');

  await limit(`reset:${clientIp(req)}`, 10);

  const user = await auth.resetPassword(token, body.password);
  if (!user) throw new HttpError(400, 'reset_invalid');

  await auth.createSession(res, user.id);
  return { user: publicUser(user) };
}

module.exports = endpoint('POST', async (body, req, res) => {
  if (body.action === 'register') return register(body, req, res);
  if (body.action === 'login') return login(body, req, res);
  if (body.action === 'reset') return reset(body, req, res);
  if (body.action === 'me') return { user: await auth.currentUser(req) };
  if (body.action === 'logout') {
    await auth.destroySession(req, res);
    return { user: null };
  }
  throw new HttpError(400, 'invalid_data');
});
