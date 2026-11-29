// POST /api/orders — оформление, список и демо-оплата заказов вошедшего покупателя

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

// ДЕМО-ОПЛАТА для учёбы: деньги не списываются и платёжного сервиса нет.
// Покупатель сам отмечает свой заказ оплаченным, поэтому для настоящих продаж так нельзя
async function payDemo(body, user) {
  if (!Number.isInteger(body.id) || body.id < 1) throw new HttpError(400, 'invalid_data');
  const mine = `orders?id=eq.${body.id}&user_id=eq.${db.value(user.id)}`;

  // Отмечаем только свой, ещё не оплаченный и не отменённый заказ
  const [paid] = await db.request(`${mine}&paid_at=is.null&status=neq.cancelled`, {
    method: 'PATCH',
    body: { paid_at: new Date().toISOString() },
    prefer: 'return=representation',
  });

  if (!paid) {
    const [order] = await db.request(`${mine}&select=paid_at`);
    if (!order) throw new HttpError(404, 'not_found');
    if (order.paid_at) return {}; // повторный клик: уже оплачен
    throw new HttpError(409, 'cannot_pay');
  }

  try {
    await sendTelegram(
      `💳 Заказ №${paid.id} оплачен (ДЕМО, настоящих денег не было)\n\nСумма: ${money(paid.total)}\nПокупатель: ${user.name}`,
    );
  } catch (error) {
    console.error(`Заказ №${paid.id}: уведомление об оплате не отправлено:`, error.message);
  }
  return {};
}

module.exports = endpoint('POST', async (body, req) => {
  const user = await requireUser(req);
  if (body.action === 'create') return createOrder(body, user);
  if (body.action === 'pay') return payDemo(body, user);
  if (body.action === 'list') {
    return {
      orders: await db.request(
        `orders?user_id=eq.${db.value(user.id)}&order=created_at.desc&limit=100` +
          '&select=id,items,total,phone,address,status,created_at,paid_at',
      ),
    };
  }
  throw new HttpError(400, 'invalid_data');
});
