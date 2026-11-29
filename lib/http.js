// Общая обёртка для серверных функций: метод, разбор запроса и ошибки.

const db = require('./supabase');

// Коды ошибок «нет таблицы, колонки, функции или связи» и «нет прав»
const SETUP_ERRORS = ['PGRST200', 'PGRST202', 'PGRST204', 'PGRST205', '42703', '42P01', '42501'];

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function endpoint(method, run) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const fail = (status, error) => res.status(status).json({ ok: false, error });

    if (req.method !== method) {
      res.setHeader('Allow', method);
      return fail(405, 'method_not_allowed');
    }

    let body;
    try {
      body = req.body || {}; // Vercel сам разбирает JSON и бросает ошибку, если он сломан
    } catch {
      return fail(400, 'invalid_data');
    }

    try {
      if (!db.isConfigured()) throw new HttpError(500, 'no_database');
      const data = await run(body, req, res);
      return res.status(200).json({ ok: true, ...data });
    } catch (error) {
      if (error instanceof HttpError) return fail(error.status, error.code);
      console.error('Ошибка сервера:', error.message); // подробности только в логах Vercel
      return fail(502, SETUP_ERRORS.includes(error.code) ? 'no_tables' : 'database_error');
    }
  };
}

module.exports = { endpoint, HttpError };
