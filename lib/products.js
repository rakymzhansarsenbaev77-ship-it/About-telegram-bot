// Проверка полей товара из админки

const { between } = require('./validate');

// Фото из папки images или обычная https-ссылка
function validImage(url) {
  if (url === '' || /^images\/[\w-]+\.(jpe?g|png|webp)$/i.test(url)) return true;
  if (url.length > 1000 || !url.startsWith('https://')) return false;
  try {
    return Boolean(new URL(url).hostname);
  } catch {
    return false;
  }
}

const RULES = {
  name: (v) => typeof v === 'string' && between(v, 1, 100),
  description: (v) => typeof v === 'string' && v.length <= 500,
  price: (v) => Number.isInteger(v) && v >= 1 && v <= 10000000,
  image_url: (v) => typeof v === 'string' && validImage(v),
  in_stock: (v) => typeof v === 'boolean',
};

// Возвращает только известные поля или null, если хоть одно неверно.
// partial = true: можно прислать часть полей (изменение товара)
function productFields(input, partial) {
  const fields = {};
  for (const [key, isValid] of Object.entries(RULES)) {
    if (input?.[key] === undefined) continue;
    const value = typeof input[key] === 'string' ? input[key].trim() : input[key];
    if (!isValid(value)) return null;
    fields[key] = value;
  }
  if (partial) return Object.keys(fields).length ? fields : null;
  return fields.name !== undefined && fields.price !== undefined ? fields : null;
}

module.exports = { productFields };
