// Работа с базой через REST API Supabase.
// Секретный ключ используется только на сервере.

function config() {
  return {
    // Убираем лишнее, если адрес скопировали вместе с /rest/v1/
    url: (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, ''),
    key: (process.env.SUPABASE_SECRET_KEY || '').trim(),
  };
}

function isConfigured() {
  const { url, key } = config();
  return Boolean(url && key);
}

async function request(path, { method = 'GET', body, prefer } = {}) {
  const { url, key } = config();
  if (!url || !key) {
    throw new Error('не заданы SUPABASE_URL или SUPABASE_SECRET_KEY');
  }

  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;

  let response, text;
  try {
    response = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers,
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    text = await response.text();
  } catch (error) {
    // Только тип ошибки: в её тексте может оказаться ключ
    throw new Error(`нет связи с Supabase (${error.name})`);
  }

  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}

  if (!response.ok) {
    const error = new Error(`Supabase ответил ${response.status}: ${data?.message || 'без описания'}`);
    error.code = data?.code;
    throw error;
  }
  return data;
}

// id, дату и статус база заполняет сама
function saveLead({ name, phone, comment }) {
  return request('leads', { method: 'POST', body: { name, phone, comment }, prefer: 'return=minimal' });
}

// Новые сверху
async function listLeads() {
  const rows = await request('leads?select=*&order=created_at.desc&limit=1000');
  return rows.map(({ created_at, ...lead }) => ({ ...lead, createdAt: created_at }));
}

// Возвращает false, если такой заявки уже нет
async function setLeadStatus(id, status) {
  const rows = await request(`leads?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: { status },
    prefer: 'return=representation',
  });
  return rows.length > 0;
}

function deleteLead(id) {
  return request(`leads?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// Число попыток входа с этого адреса, включая текущую (см. supabase/login_attempts.sql)
function registerLoginAttempt(ip) {
  return request('rpc/register_login_attempt', { method: 'POST', body: { client_ip: ip } });
}

function resetLoginAttempts(ip) {
  return request(`login_attempts?ip=eq.${encodeURIComponent(ip)}`, { method: 'DELETE' });
}

module.exports = {
  isConfigured,
  saveLead,
  listLeads,
  setLeadStatus,
  deleteLead,
  registerLoginAttempt,
  resetLoginAttempts,
};
