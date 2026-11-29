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

module.exports = endpoint('POST', async (body, req) => {
  const user = await requireUser(req);
  if (body.action === 'set') await setQuantity(user.id, body.product_id, body.quantity);
  else if (body.action !== 'list') throw new HttpError(400, 'invalid_data');
  return { items: await listCart(user.id) };
});
