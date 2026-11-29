// Запросы к базе через REST API Supabase.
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
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;

  let response, text;
  try {
    response = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers,
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(6000),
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
    error.reason = data?.message;
    throw error;
  }
  return data;
}

// Значение для фильтра в адресе: users?email=eq.<значение>
const value = (v) => encodeURIComponent(v);

module.exports = { isConfigured, request, value };
