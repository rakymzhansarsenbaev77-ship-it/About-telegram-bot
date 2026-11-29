// Сообщение в Telegram. Токен и chat id берутся только из переменных окружения.

async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    throw new Error('не заданы TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID');
  }

  let response, result;
  try {
    // Обычный текст без parse_mode: символы из формы не ломают сообщение
    response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000) }),
      signal: AbortSignal.timeout(5000),
    });
    result = await response.json();
  } catch (error) {
    // Только тип ошибки: в её тексте может оказаться адрес с токеном
    throw new Error(`нет связи с Telegram (${error.name})`);
  }

  if (!response.ok || !result.ok) {
    throw new Error(`Telegram отклонил сообщение: ${response.status} ${result.description || ''}`);
  }
}

module.exports = { sendTelegram };
