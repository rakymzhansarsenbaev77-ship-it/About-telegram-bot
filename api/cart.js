// POST /api/cart — корзина вошедшего покупателя

const db = require('../lib/supabase');
const { endpoint, HttpError } = require('../lib/http');
const { requireUser } = require('../lib/auth');

async function listCart(userId) {
  const rows = await db.request(
    `cart_items?user_id=eq.${db.value(userId)}&order=created_at,product_id` +
      '&select=quantity,product:products(id,name,price,image_url,in_stock)',
  );
  return rows.map(({ quantity, product: { id, ...product } }) => ({ product_id: id, ...product, quantity }));
}

// Устанавливает количество товара. 0 — убрать из корзины
async function setQuantity(userId, productId, quantity) {
  if (!Number.isInteger(productId) || productId < 1 || !Number.isInteger(quantity) || quantity < 0 || quantity > 99) {
    throw new HttpError(400, 'invalid_data');
  }

  if (quantity === 0) {
    await db.request(`cart_items?user_id=eq.${db.value(userId)}&product_id=eq.${productId}`, { method: 'DELETE' });
    return;
  }

  const [product] = await db.request(`products?id=eq.${productId}&select=in_stock`);
  if (!product?.in_stock) throw new HttpError(409, 'unavailable');

  await db.request('cart_items?on_conflict=user_id,product_id', {
    method: 'POST',
    body: { user_id: userId, product_id: productId, quantity },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

const isQuantity = (i) =>
  Number.isInteger(i?.product_id) && i.product_id > 0 &&
  Number.isInteger(i.quantity) && i.quantity >= 1 && i.quantity <= 99;

// Переносит корзину, собранную без входа. Берётся большее из двух количеств,
// поэтому повторный запрос ничего не удвоит
async function merge(userId, items) {
  if (!Array.isArray(items) || items.length > 50 || !items.every(isQuantity)) {
    throw new HttpError(400, 'invalid_data');
  }
  if (!items.length) return;

  const ids = [...new Set(items.map((i) => i.product_id))];
  const [products, current] = await Promise.all([
    db.request(`products?id=in.(${ids.join(',')})&select=id`),
    db.request(`cart_items?user_id=eq.${db.value(userId)}&select=product_id,quantity`),
  ]);
  const existing = new Set(products.map((p) => p.id)); // удалённые товары пропускаем

  const rows = ids.filter((id) => existing.has(id)).map((id) => ({
    user_id: userId,
    product_id: id,
    quantity: Math.max(...[...items, ...current].filter((i) => i.product_id === id).map((i) => i.quantity)),
  }));
  if (!rows.length) return;

  await db.request('cart_items?on_conflict=user_id,product_id', {
    method: 'POST',
    body: rows,
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

module.exports = endpoint('POST', async (body, req) => {
  const user = await requireUser(req);
  if (body.action === 'set') await setQuantity(user.id, body.product_id, body.quantity);
  else if (body.action === 'merge') await merge(user.id, body.items);
  else if (body.action !== 'list') throw new HttpError(400, 'invalid_data');
  return { items: await listCart(user.id) };
});
