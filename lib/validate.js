// Проверка данных из форм

const text = (value) => (typeof value === 'string' ? value.trim() : '');

const between = (value, min, max) => value.length >= min && value.length <= max;

// Похоже на телефон: цифры (от 10 до 15), «+» только в начале, пробелы, дефисы
// и не больше одной пары скобок вокруг цифр. Такая же проверка есть в app.js
function looksLikePhone(phone) {
  const plain = phone.replace(/\((\d+)\)/, '$1');
  const digits = plain.replace(/\D/g, '').length;
  return phone.length <= 20 && /^\+?\d(?:[ -]*\d)*$/.test(plain) && digits >= 10 && digits <= 15;
}

const looksLikeEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

module.exports = { text, between, looksLikePhone, looksLikeEmail };
