// Серверная функция Vercel: POST /api/send
// Принимает заявку из формы, отправляет её в Telegram и сохраняет в Supabase.
// Токены и ключи берутся только из переменных окружения.

const { saveLead } = require('../lib/supabase');

const LIMITS = { name: 100, phone: 20, comment: 1000 };

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isValid({ name, phone, comment }) {
  return (
    name.length > 0 &&
    name.length <= LIMITS.name &&
    phone.length <= LIMITS.phone &&
    /^\+?[0-9\s()-]+$/.test(phone) &&
    phone.replace(/\D/g, '').length >= 10 &&
    comment.length <= LIMITS.comment
  );
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  let body;
  try {
    body = req.body; // Vercel сам разбирает JSON и бросает ошибку, если он сломан
  } catch {
    return res.status(400).json({ ok: false, error: 'invalid_data' });
  }

  const request = {
    name: clean(body?.name),
    phone: clean(body?.phone),
    comment: clean(body?.comment),
  };

  // hp_field — скрытое поле: люди его не видят, а простые спам-боты заполняют
  if (clean(body?.hp_field) || !isValid(request)) {
    return res.status(400).json({ ok: false, error: 'invalid_data' });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('Не заданы TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID');
    return res.status(500).json({ ok: false, error: 'not_configured' });
  }

  // Обычный текст без parse_mode: символы из формы не ломают сообщение
  const text = [
    '📩 Новая заявка с сайта',
    '',
    `Имя: ${request.name}`,
    `Телефон: ${request.phone}`,
    `Комментарий: ${request.comment || '—'}`,
  ].join('\n');

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(8000),
    });
    const result = await response.json();

    if (!response.ok || !result.ok) {
      // Причина видна в логах Vercel, посетителю сайта она не передаётся
      console.error('Telegram отклонил сообщение:', response.status, result.description);
      return res.status(502).json({ ok: false, error: 'telegram_error' });
    }
  } catch (error) {
    // Пишем только тип ошибки: в тексте ошибки может оказаться адрес с токеном
    console.error('Не удалось связаться с Telegram:', error.name);
    return res.status(502).json({ ok: false, error: 'telegram_error' });
  }

  // Сначала Telegram, потом база: недоступная база не мешает доставке.
  // Заявка уже доставлена, поэтому сбой сохранения только записываем в лог
  try {
    await saveLead(request);
  } catch (error) {
    console.error('Заявка не сохранена в базу:', error.message);
  }

  return res.status(200).json({ ok: true });
};
