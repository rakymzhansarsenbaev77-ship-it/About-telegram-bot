// POST /api/orders — оформление и список заказов вошедшего покупателя

const db = require('../lib/supabase');
const { endpoint, HttpError } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const { limit } = require('../lib/limit');
const { text, between, looksLikePhone } = require('../lib/validate');
const { sendTelegram } = require('../lib/telegram');

// Ошибки, которые возвращает функция create_order в базе
const ORDER_ERRORS = ['cart_empty', 'unavailable', 'cart_changed'];

const money = (value) => `${value.toLocaleString('ru-RU')} ₸`;

async function notify(orderId, user) {
  const [order] = await db.request(`orders?id=eq.${orderId}&select=*`);
  await sendTelegram(
    [
      `🛒 Новый заказ №${order.id}`,
      '',
      ...order.items.map((i) => `• ${i.name} × ${i.quantity} = ${money(i.price * i.quantity)}`),
      '',
      `Итого: ${money(order.total)}`,
      `Покупатель: ${user.name}`,
      `Телефон: ${order.phone}`,
      `Адрес: ${order.address}`,
    ].join('\n'),
  );
}

async function createOrder(body, user) {
  const phone = text(body.phone);
  const address = text(body.address);
  if (!looksLikePhone(phone) || !between(address, 5, 300) || !Number.isInteger(body.expected_total)) {
    throw new HttpError(400, 'invalid_data');
  }

  await limit(`order:${user.id}`, 10);

  let orderId;
  try {
    orderId = await db.request('rpc/create_order', {
      method: 'POST',
      body: { p_user_id: user.id, p_phone: phone, p_address: address, p_expected_total: body.expected_total },
    });
  } catch (error) {
    if (ORDER_ERRORS.includes(error.reason)) throw new HttpError(409, error.reason);
    throw error;
  }

  // Заказ уже в базе, поэтому сбой уведомления не считаем неудачей
  try {
    await notify(orderId, user);
  } catch (error) {
    console.error(`Заказ №${orderId}: уведомление не отправлено:`, error.message);
  }

  return { order_id: orderId };
}

module.exports = endpoint('POST', async (body, req) => {
  const user = await requireUser(req);
  if (body.action === 'create') return createOrder(body, user);
  if (body.action === 'list') {
    return {
      orders: await db.request(
        `orders?user_id=eq.${db.value(user.id)}&order=created_at.desc&limit=100` +
          '&select=id,items,total,phone,address,status,created_at',
      ),
    };
  }
  throw new HttpError(400, 'invalid_data');
});
