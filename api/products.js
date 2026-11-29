// GET /api/products — каталог товаров

const db = require('../lib/supabase');
const { endpoint } = require('../lib/http');

module.exports = endpoint('GET', async () => ({
  products: await db.request('products?select=id,name,description,price,image_url,in_stock&order=id'),
}));
