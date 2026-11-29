// Фронтенд магазина. Все данные проверяет и хранит сервер (папка api).

const SHOP_PHONE = '+7 777 123 45 67';

const STATUSES = {
  new: 'Новый',
  progress: 'В работе',
  shipped: 'Отправлен',
  done: 'Выполнен',
  cancelled: 'Отменён',
};

// Фото из папки images, которые можно выбрать для товара в админке
const PHOTOS = [
  'espresso', 'ethiopia', 'colombia', 'brazil', 'drip',
  'french-press', 'beans', 'latte', 'pour-over', 'chemex',
].map((name) => `images/${name}.jpg`);

const MESSAGES = {
  wrong_credentials: 'Неверный email или пароль',
  email_taken: 'Этот email уже зарегистрирован. Попробуйте войти.',
  invalid_data: 'Проверьте заполненные поля',
  too_many_attempts: 'Слишком много попыток. Подождите 15 минут.',
  login_required: 'Войдите, чтобы продолжить',
  unavailable: 'Товар закончился. Удалите его из корзины.',
  cart_changed: 'Цены или корзина изменились. Проверьте и оформите заказ снова.',
  cart_empty: 'Корзина пуста. Проверьте «Мои заказы»: возможно, заказ уже оформлен.',
  wrong_password: 'Неверный пароль',
  no_password: 'В Vercel не задана переменная ADMIN_PASSWORD (минимум 8 символов).',
  no_database: 'В Vercel не заданы SUPABASE_URL или SUPABASE_SECRET_KEY.',
  no_tables: 'База не настроена: выполните SQL в Supabase.',
  database_error: 'Ошибка базы данных. Попробуйте ещё раз.',
  not_found: 'Запись не найдена. Обновите список.',
  name_taken: 'Товар с таким названием уже есть.',
  reset_invalid: 'Ссылка недействительна или устарела. Попросите новую.',
  cannot_pay: 'Этот заказ нельзя оплатить.',
  network: 'Не удалось связаться с сервером.',
};

const $ = (id) => document.getElementById(id);
const clone = (id) => $(id).content.firstElementChild.cloneNode(true);
const money = (value) => new Intl.NumberFormat('ru-RU').format(value) + ' ₸';
const message = (error) => MESSAGES[error.code] || 'Что-то пошло не так.';

const state = {
  ready: false, // уже известно, вошёл ли покупатель
  user: null,
  products: null, // каталог, пока не загружен — null
  cart: [], // корзина вошедшего покупателя (хранится на сервере)
  cartLoaded: false,
  cartError: '',
};

// Запрос к серверу. Без body — GET, с body — POST
async function api(path, body) {
  let response, result;
  try {
    response = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    result = await response.json();
  } catch {
    throw Object.assign(new Error('network'), { code: 'network' });
  }
  if (!response.ok || !result.ok) {
    throw Object.assign(new Error(result.error), { code: result.error });
  }
  return result;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3000);
}

// Текст со ссылкой внутри пустого блока: «Войдите, чтобы …»
function loginPrompt(element, text) {
  const link = document.createElement('a');
  link.href = '#account';
  link.textContent = 'Войдите';
  element.replaceChildren(link, ' ' + text);
}

// Показывает фото товара, а если его нет или оно не открылось — значок чашки
function showPicture(container, url) {
  const allowed = /^images\/[\w-]+\.(jpe?g|png|webp)$/i.test(url) || url.startsWith('https://');
  if (!allowed) {
    container.replaceChildren('☕');
    return;
  }
  const image = document.createElement('img');
  image.alt = '';
  image.loading = 'lazy';
  image.onerror = () => container.replaceChildren('☕');
  image.src = url;
  container.replaceChildren(image);
}

function setUser(user) {
  const changed = state.user?.id !== user?.id;
  state.user = user;
  if (changed) {
    state.cart = [];
    state.cartLoaded = false;
    state.cartError = '';
    ordersShown = '';
    $('orders-list').replaceChildren();
    $('order-form').reset();
    $('order-form').elements.phone.setCustomValidity('');
    $('order-error').replaceChildren();
    $('order-success').hidden = true;
    $('cart-content').hidden = false;
    $('payment').close();
    if (user) $('order-form').elements.phone.value = user.phone;
  }
  $('account-tab').textContent = user ? user.name : 'Войти';
  renderAccount();
  renderCart();
}

// Сервер сказал, что вход закончился
function sessionExpired(error) {
  if (error.code !== 'login_required') return false;
  setUser(null);
  askToLogin('Вход закончился. Войдите ещё раз.');
  return true;
}

// ===== Корзина без входа =====

// Пока покупатель не вошёл, корзина лежит в его браузере
const GUEST_KEY = 'guest-cart';
let guestMemory = null; // запасной вариант, если браузер не даёт сохранять

function readGuest() {
  let items = guestMemory;
  try {
    items = items || JSON.parse(localStorage.getItem(GUEST_KEY));
  } catch {}
  if (!Array.isArray(items)) return [];
  return items
    .filter((i) => Number.isInteger(i?.product_id) && i.product_id > 0 &&
      Number.isInteger(i.quantity) && i.quantity >= 1 && i.quantity <= 99)
    .slice(0, 50);
}

function writeGuest(items) {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(items));
    guestMemory = null;
  } catch {
    guestMemory = items;
  }
}

// ===== Каталог =====

let catalogShown = '';

async function loadProducts() {
  if (!catalogShown) $('catalog-message').textContent = 'Загрузка…';
  try {
    const { products } = await api('/api/products');
    state.products = products;
    state.cartError = state.user ? state.cartError : '';
    // Удалённые из каталога товары убираем из корзины без входа
    const guest = readGuest();
    const kept = guest.filter((i) => products.some((p) => p.id === i.product_id));
    if (kept.length !== guest.length) writeGuest(kept);

    $('catalog-message').textContent = products.length ? '' : 'Товаров пока нет';
    const json = JSON.stringify(products);
    if (json !== catalogShown) {
      catalogShown = json;
      $('products').replaceChildren(...products.map(productCard));
    }
  } catch (error) {
    $('catalog-message').textContent = `Не удалось загрузить каталог. ${message(error)}`;
    if (!state.user && !state.products) state.cartError = message(error);
  }
  renderCart();
}

function productCard(product, index) {
  const item = clone('product-template');
  item.style.animationDelay = Math.min(index, 10) * 0.07 + 's';
  item.classList.toggle('out', !product.in_stock);
  item.querySelector('h3').textContent = product.name;
  item.querySelector('p').textContent = product.description;
  item.querySelector('.price').textContent = money(product.price);
  showPicture(item.querySelector('.picture'), product.image_url);

  const button = item.querySelector('button');
  button.textContent = product.in_stock ? 'В корзину' : 'Нет в наличии';
  button.disabled = !product.in_stock;
  button.addEventListener('click', async () => {
    button.disabled = true;
    if (await changeQuantity(product.id, 1)) toast('Добавлено в корзину');
    button.disabled = false;
  });
  return item;
}

// Кнопки первого экрана прокручивают к нужному блоку.
// Обычные ссылки-якоря не подходят: адрес после # переключает разделы
document.querySelectorAll('[data-scroll]').forEach((button) => {
  button.addEventListener('click', () => $(button.dataset.scroll).scrollIntoView({ behavior: 'smooth' }));
});

// Нажатие на ссылку открытого каталога не меняет адрес, поэтому прокручиваем сами
document.querySelectorAll('a[href="#catalog"]').forEach((link) => {
  link.addEventListener('click', (event) => {
    if (currentView() !== 'catalog') return;
    event.preventDefault();
    const list = link.closest('.footer nav');
    if (list) $('catalog-start').scrollIntoView({ behavior: 'smooth' });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

// ===== Корзина =====

// Запросы корзины идут по очереди, чтобы быстрые клики не перебивали друг друга
let cartQueue = Promise.resolve(true);

// Берёт корзину с сервера. Всё, что было собрано без входа, сначала переносится туда
async function syncCart(same) {
  const guest = readGuest();
  const { items } = await api('/api/cart', guest.length ? { action: 'merge', items: guest } : { action: 'list' });
  if (guest.length) writeGuest([]);
  if (!same()) return;
  state.cart = items;
  state.cartLoaded = true;
}

function queueCart(makeRequest) {
  const owner = state.user?.id;
  const same = () => Boolean(owner) && state.user?.id === owner;

  cartQueue = cartQueue.then(async () => {
    if (!same()) return false;
    state.cartError = '';
    try {
      // Перед изменением нужно знать, что уже лежит в корзине
      if (!makeRequest || !state.cartLoaded) await syncCart(same);
      if (makeRequest) {
        const { items } = await api('/api/cart', makeRequest());
        if (same()) state.cart = items;
      }
      if (same()) renderCart();
      return true;
    } catch (error) {
      if (same() && !sessionExpired(error)) {
        toast(message(error));
        if (!state.cartLoaded) state.cartError = message(error);
        renderCart();
        if (error.code === 'unavailable') loadProducts();
      }
      return false;
    }
  });
  return cartQueue;
}

// Загружает свежую корзину
const loadCart = () => queueCart(null);

// step = 0 убирает товар из корзины
const newQuantity = (current, step) => (step === 0 ? 0 : Math.min(99, Math.max(0, current + step)));

function changeQuantity(productId, step) {
  const find = (items) => items.find((i) => i.product_id === productId)?.quantity || 0;

  if (!state.user) {
    const items = readGuest();
    const quantity = newQuantity(find(items), step);
    const next = items.some((i) => i.product_id === productId)
      ? items.map((i) => (i.product_id === productId ? { product_id: productId, quantity } : i))
      : [...items, { product_id: productId, quantity }];
    writeGuest(next.filter((i) => i.quantity > 0));
    renderCart();
    return Promise.resolve(true);
  }

  return queueCart(() => ({
    action: 'set',
    product_id: productId,
    quantity: newQuantity(find(state.cart), step),
  }));
}

// Товары в корзине вместе с названиями и ценами
function cartItems() {
  if (state.user) return state.cart;
  return readGuest().flatMap(({ product_id, quantity }) => {
    const product = state.products?.find((p) => p.id === product_id);
    if (!product) return [];
    const { name, price, image_url, in_stock } = product;
    return [{ product_id, name, price, image_url, in_stock, quantity }];
  });
}

const cartTotal = () => cartItems().reduce((sum, i) => sum + i.price * i.quantity, 0);

let sendingOrder = false;
let lastOrder = null; // только что оформленный заказ, чтобы сразу предложить оплату
let shownCount = 0;

function renderCart() {
  const stored = state.user ? state.cart : readGuest();
  const count = stored.reduce((sum, i) => sum + i.quantity, 0);
  const badge = $('cart-count');
  badge.textContent = count;
  badge.hidden = count === 0;
  if (count > shownCount) {
    badge.classList.remove('bump');
    void badge.offsetWidth; // чтобы анимация запустилась заново
    badge.classList.add('bump');
  }
  shownCount = count;

  const loading = !state.ready || (state.user ? !state.cartLoaded : !state.products && count > 0);
  const items = loading ? [] : cartItems();

  if (loading) {
    $('cart-message').textContent = state.cartError || 'Загрузка…';
  } else if (!items.length) {
    const link = document.createElement('a');
    link.href = '#catalog';
    link.textContent = 'Перейти в каталог';
    $('cart-message').replaceChildren('Корзина пуста. ', link);
  } else {
    $('cart-message').textContent = '';
  }

  $('cart-list').replaceChildren(...items.map((product) => {
    const item = clone('cart-template');
    item.classList.toggle('unavailable', !product.in_stock);
    showPicture(item.querySelector('.thumb'), product.image_url);
    item.querySelector('h2').textContent = product.name;
    item.querySelector('p').textContent = product.in_stock ? money(product.price) : 'Нет в наличии: удалите товар';
    item.querySelector('.quantity span').textContent = product.quantity;
    item.querySelector('.line-sum').textContent = money(product.price * product.quantity);
    item.querySelectorAll('[data-step]').forEach((button) => {
      const step = Number(button.dataset.step);
      button.disabled = !product.in_stock || (step < 0 ? product.quantity <= 1 : product.quantity >= 99);
      button.addEventListener('click', () => changeQuantity(product.product_id, step));
    });
    item.querySelector('.remove').addEventListener('click', () => changeQuantity(product.product_id, 0));
    return item;
  }));

  const unavailable = items.some((i) => !i.in_stock);
  $('summary').hidden = items.length === 0;
  $('cart-total').textContent = money(cartTotal());
  $('guest-checkout').hidden = Boolean(state.user);
  $('order-form').hidden = !state.user;
  $('order-button').disabled = sendingOrder || unavailable;
  $('order-button').textContent = sendingOrder ? 'Оформляем…' : 'Оформить заказ';
}

$('login-to-order').addEventListener('click', () => {
  askToLogin('Войдите или зарегистрируйтесь, чтобы оформить заказ. Корзина сохранится.', 'cart');
});

// Корзину без входа могли изменить в другой вкладке браузера
window.addEventListener('storage', () => renderCart());

function showOrderError(error) {
  const known = ['cart_empty', 'unavailable', 'cart_changed', 'invalid_data', 'too_many_attempts'];
  if (known.includes(error.code)) {
    $('order-error').textContent = message(error);
    return;
  }
  // Неизвестно, дошёл ли заказ: честно говорим об этом и даём телефон
  const link = document.createElement('a');
  link.href = 'tel:' + SHOP_PHONE.replace(/\s/g, '');
  link.textContent = SHOP_PHONE;
  $('order-error').replaceChildren(
    'Не удалось подтвердить заказ. Загляните в «Мои заказы», прежде чем повторять, или позвоните нам:',
    link,
  );
}

$('order-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sendingOrder || !state.user) return;
  const owner = state.user.id;
  const { phone, address } = Object.fromEntries(new FormData(event.target));

  sendingOrder = true;
  $('order-error').replaceChildren();
  renderCart();
  try {
    await cartQueue; // дожидаемся последних изменений корзины
    const total = cartTotal();
    const { order_id } = await api('/api/orders', { action: 'create', phone, address, expected_total: total });
    if (state.user?.id !== owner) return;
    state.cart = [];
    lastOrder = { id: order_id, total };
    $('pay-now').hidden = false;
    $('order-success-title').textContent = `Заказ №${order_id} оформлен!`;
    $('cart-content').hidden = true;
    $('order-success').hidden = false;
  } catch (error) {
    if (state.user?.id !== owner || sessionExpired(error)) return;
    showOrderError(error);
    await loadCart();
    loadProducts();
  } finally {
    sendingOrder = false;
    renderCart();
  }
});

// ===== Заказы =====

function orderCard(order, forAdmin) {
  const item = clone('order-template');
  item.dataset.id = order.id;
  item.classList.add(order.status);
  item.querySelector('h2').textContent = `Заказ №${order.id}`;
  item.querySelector('time').textContent = new Date(order.created_at).toLocaleString('ru-RU');
  // textContent, а не innerHTML: текст от покупателя не выполнится как код
  if (forAdmin) {
    item.querySelector('.customer').textContent =
      `${order.user?.name || '—'} · ${order.phone} · ${order.user?.email || ''}`;
  }
  item.querySelector('.lines').replaceChildren(...order.items.map((line) => {
    const row = document.createElement('li');
    row.textContent = `${line.name} × ${line.quantity} — ${money(line.price * line.quantity)}`;
    return row;
  }));
  item.querySelector('.address').textContent = `Адрес: ${order.address}`;
  item.querySelector('.sum').textContent = money(order.total);

  const badge = item.querySelector('.status-badge');
  const select = item.querySelector('select');
  badge.textContent = STATUSES[order.status];
  select.replaceChildren(...Object.entries(STATUSES).map(([value, label]) => new Option(label, value)));
  select.value = order.status;
  badge.hidden = forAdmin;
  select.hidden = !forAdmin;

  const paid = Boolean(order.paid_at);
  const cancelled = order.status === 'cancelled';
  const payment = item.querySelector('.payment');
  payment.textContent = paid ? 'Оплачен (демо)' : 'Не оплачен';
  payment.classList.toggle('paid', paid);
  const pay = item.querySelector('.pay');
  pay.hidden = forAdmin || paid || cancelled;
  pay.addEventListener('click', () => openPayment(order));
  item.querySelector('.payment-row').hidden = cancelled && !paid;
  return item;
}

let ordersShown = '';

async function loadOrders() {
  if (!state.ready) {
    $('orders-message').textContent = 'Загрузка…';
    return;
  }
  if (!state.user) {
    loginPrompt($('orders-message'), 'чтобы видеть свои заказы');
    return;
  }
  const owner = state.user.id;
  if (!ordersShown) $('orders-message').textContent = 'Загрузка…';
  try {
    const { orders } = await api('/api/orders', { action: 'list' });
    if (state.user?.id !== owner) return;
    $('orders-message').textContent = orders.length ? '' : 'Заказов пока нет';
    const json = JSON.stringify(orders);
    if (json === ordersShown) return;
    ordersShown = json;
    $('orders-list').replaceChildren(...orders.map((order) => orderCard(order, false)));
  } catch (error) {
    if (state.user?.id === owner && !sessionExpired(error)) $('orders-message').textContent = message(error);
  }
}

// ===== Демо-оплата =====
// Учебная имитация: карту не спрашиваем и деньги не списываем

let payingOrder = null;

function openPayment(order) {
  payingOrder = order.id;
  $('payment-title').textContent = `Заказ №${order.id}`;
  $('payment-sum').textContent = money(order.total);
  $('payment-error').textContent = '';
  $('payment').showModal();
}

$('pay-now').addEventListener('click', () => openPayment(lastOrder));
$('payment-cancel').addEventListener('click', () => $('payment').close());

$('payment-confirm').addEventListener('click', async () => {
  const button = $('payment-confirm');
  if (button.disabled || !state.user) return;
  const id = payingOrder;
  const owner = state.user.id;
  button.disabled = true;
  button.textContent = 'Обрабатываем…';
  $('payment-error').textContent = '';
  try {
    await api('/api/orders', { action: 'pay', id });
    if (state.user?.id !== owner) return;
    if (lastOrder?.id === id) $('pay-now').hidden = true;
    if (payingOrder === id) $('payment').close();
    toast(`Заказ №${id} оплачен (демо)`);
  } catch (error) {
    if (state.user?.id !== owner || sessionExpired(error)) return;
    $('payment-error').textContent = ['network', 'database_error'].includes(error.code)
      ? 'Не удалось подтвердить оплату. Проверьте заказ в «Моих заказах».'
      : message(error);
  } finally {
    button.disabled = false;
    button.textContent = 'Оплатить';
    if (currentView() === 'orders') loadOrders();
  }
});

// ===== Вход и регистрация =====

let accountMode = 'login';
let accountNote = '';
let returnTo = ''; // куда вернуться после входа

function renderAccount() {
  $('guest').hidden = Boolean(state.user);
  $('profile').hidden = !state.user;
  $('account-note').textContent = accountNote;
  $('login-form').hidden = accountMode !== 'login';
  $('register-form').hidden = accountMode !== 'register';
  document.querySelectorAll('#account-switch button').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.mode === accountMode);
  });
  if (state.user) {
    $('profile-name').textContent = state.user.name;
    $('profile-info').textContent = `${state.user.email} · ${state.user.phone}`;
  }
}

function askToLogin(note, back = '') {
  accountNote = note;
  returnTo = back;
  $('account-error').textContent = '';
  renderAccount();
  location.hash = 'account';
}

$('account-switch').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  accountMode = button.dataset.mode;
  $('account-error').textContent = '';
  renderAccount();
});

for (const action of ['login', 'register']) {
  $(`${action}-form`).addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('.btn');
    if (button.disabled) return;
    button.disabled = true;
    $('account-error').textContent = '';
    try {
      const { user } = await api('/api/auth', { ...Object.fromEntries(new FormData(form)), action });
      const target = returnTo || 'catalog';
      form.reset();
      accountNote = '';
      returnTo = '';
      setUser(user);
      loadCart();
      location.hash = target;
      toast(`Здравствуйте, ${user.name}!`);
    } catch (error) {
      $('account-error').textContent = message(error);
    } finally {
      button.disabled = false;
    }
  });
}

$('forgot-button').addEventListener('click', () => {
  $('forgot').hidden = !$('forgot').hidden;
  $('forgot-button').setAttribute('aria-expanded', !$('forgot').hidden);
});

// Ключ из ссылки вида #reset=…, которую выдаёт администратор
const resetToken = () => location.hash.match(/^#reset=([a-f0-9]{64})$/)?.[1] || '';

$('reset-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('.btn');
  const { password, repeat } = Object.fromEntries(new FormData(form));
  if (button.disabled) return;
  if (password !== repeat) {
    $('reset-error').textContent = 'Пароли не совпадают';
    return;
  }
  button.disabled = true;
  $('reset-error').textContent = '';
  try {
    const { user } = await api('/api/auth', { action: 'reset', token: resetToken(), password });
    form.reset();
    setUser(user);
    loadCart();
    location.replace('#catalog'); // использованная ссылка не остаётся в истории
    toast('Пароль изменён. Вы вошли.');
  } catch (error) {
    $('reset-error').textContent = message(error);
  } finally {
    button.disabled = false;
  }
});

$('logout').addEventListener('click', async () => {
  $('logout-error').textContent = '';
  try {
    await api('/api/auth', { action: 'logout' });
    setUser(null);
    location.hash = 'catalog';
  } catch (error) {
    // Не делаем вид, что вышли, если сервер этого не подтвердил
    $('logout-error').textContent = `Выйти не удалось. ${message(error)}`;
  }
});

// ===== Админка =====

// Пароль помним, пока открыта эта вкладка браузера
let adminPassword = sessionStorage.getItem('admin-password') || '';
let adminSection = 'orders';
let adminOrders = [];
let adminProducts = [];
let adminUsers = [];
let adminRequest = 0; // номер последней загрузки, чтобы не показать устаревший ответ

const adminApi = (body, password = adminPassword) => api('/api/admin', { ...body, password });

$('filter').append(...Object.entries(STATUSES).map(([value, label]) => new Option(label, value)));

function renderAdminAccess() {
  $('admin-login').hidden = Boolean(adminPassword);
  $('admin-panel').hidden = !adminPassword;
  $('admin-tab').hidden = !adminPassword;
  $('admin-orders').hidden = adminSection !== 'orders';
  $('admin-products').hidden = adminSection !== 'products';
  $('admin-users').hidden = adminSection !== 'users';
  document.querySelectorAll('#admin-switch button').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.section === adminSection);
  });
}

const animateItem = (item, index) => {
  item.classList.add('enter');
  item.style.animationDelay = Math.min(index, 10) * 0.05 + 's';
};

function renderOrders(animate = false) {
  const stats = [['Всего', adminOrders.length]].concat(
    Object.entries(STATUSES).map(([status, label]) => [label, adminOrders.filter((o) => o.status === status).length]),
  );
  $('stats').replaceChildren(...stats.map(([label, count]) => {
    const box = document.createElement('div');
    const number = document.createElement('strong');
    box.className = 'stat';
    number.textContent = count;
    box.append(label, number);
    return box;
  }));

  const query = $('search').value.trim().toLowerCase();
  const filter = $('filter').value;
  const visible = adminOrders
    .filter((o) => filter === 'all' || o.status === filter)
    .filter((o) =>
      [`№${o.id}`, o.user?.name, o.user?.email, o.phone, o.address, ...o.items.map((i) => i.name)]
        .join(' ')
        .toLowerCase()
        .includes(query),
    );

  $('admin-list').replaceChildren(...visible.map((order, index) => {
    const item = orderCard(order, true);
    if (animate) animateItem(item, index);
    return item;
  }));
  $('admin-message').textContent = visible.length ? '' : adminOrders.length ? 'Ничего не найдено' : 'Заказов пока нет';
}

function renderProducts(animate = false) {
  $('admin-product-list').replaceChildren(...adminProducts.map((product, index) => {
    const item = clone('admin-product-template');
    item.dataset.id = product.id;
    showPicture(item.querySelector('.thumb'), product.image_url);
    item.querySelector('h2').textContent = product.name;
    item.querySelector('p').textContent = money(product.price);
    item.querySelector('input').checked = product.in_stock;
    item.querySelector('em').textContent = product.in_stock ? 'В наличии' : 'Нет в наличии';
    item.querySelector('button').addEventListener('click', () => openEditor(product));
    if (animate) animateItem(item, index);
    return item;
  }));
  $('admin-product-message').textContent = adminProducts.length ? '' : 'Товаров пока нет';
}

// Ссылка, открывающая чат WhatsApp с готовым сообщением
function whatsappLink(phone, text) {
  let digits = phone.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) digits = '7' + digits.slice(1);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

async function createResetLink(user, button) {
  const question = `Создать ссылку для нового пароля?\n${user.name}, ${user.email}\nПрежняя ссылка перестанет работать.`;
  if (!confirm(question)) return;
  button.disabled = true;
  $('admin-error').textContent = '';
  try {
    const { token } = await adminApi({ action: 'reset_link', user_id: user.id });
    if (!adminPassword) return;
    const url = `${location.origin}${location.pathname}#reset=${token}`;
    $('reset-user').textContent = `${user.name} · ${user.phone}`;
    $('reset-url').value = url;
    $('reset-whatsapp').href = whatsappLink(user.phone, `Ссылка для нового пароля (действует 1 час): ${url}`);
    $('reset-copy').textContent = 'Скопировать';
    $('reset-dialog').showModal();
  } catch (error) {
    adminFailed(error);
    toast(message(error));
  } finally {
    button.disabled = false;
  }
}

function renderUsers(animate = false) {
  const query = $('user-search').value.trim().toLowerCase();
  // Телефон ищем по цифрам, чтобы не мешали пробелы и скобки
  const digits = /^[\d\s()+-]+$/.test(query) ? query.replace(/\D/g, '') : '';
  const visible = adminUsers.filter((u) =>
    `${u.name} ${u.email} ${u.phone}`.toLowerCase().includes(query) ||
    (digits && u.phone.replace(/\D/g, '').includes(digits)),
  );

  $('admin-user-list').replaceChildren(...visible.map((user, index) => {
    const item = clone('admin-user-template');
    item.querySelector('h2').textContent = user.name;
    item.querySelector('p').textContent = `${user.email} · ${user.phone}`;
    const button = item.querySelector('button');
    button.addEventListener('click', () => createResetLink(user, button));
    if (animate) animateItem(item, index);
    return item;
  }));
  $('admin-user-message').textContent = visible.length ? '' : adminUsers.length ? 'Ничего не найдено' : 'Покупателей пока нет';
}

const adminList = (section) => ({ orders: adminOrders, products: adminProducts, users: adminUsers })[section];
const renderSection = (section, animate) =>
  ({ orders: renderOrders, products: renderProducts, users: renderUsers })[section](animate);

function adminLogout(text = '') {
  adminPassword = '';
  adminOrders = [];
  adminProducts = [];
  adminUsers = [];
  adminRequest++;
  sessionStorage.removeItem('admin-password');
  $('admin-list').replaceChildren();
  $('admin-product-list').replaceChildren();
  $('admin-user-list').replaceChildren();
  $('editor').close();
  $('reset-dialog').close();
  $('admin-login-error').textContent = text;
  renderAdminAccess();
}

function adminFailed(error) {
  if (error.code === 'wrong_password') adminLogout(message(error));
  else $('admin-error').textContent = message(error);
}

// Загружает открытый раздел: заказы, товары или покупателей
async function loadAdmin(animate = false) {
  const number = ++adminRequest;
  const section = adminSection;
  try {
    const result = await adminApi({ action: section === 'orders' ? 'list' : section });
    if (number !== adminRequest) return;
    $('admin-error').textContent = '';
    const fresh = result[section];
    const changed = JSON.stringify(adminList(section)) !== JSON.stringify(fresh);
    if (section === 'orders') adminOrders = fresh;
    else if (section === 'products') adminProducts = fresh;
    else adminUsers = fresh;
    if (changed || animate) renderSection(section, animate);
  } catch (error) {
    if (number === adminRequest) adminFailed(error);
  }
}

// Сохраняет изменение и перечитывает список с сервера
async function adminChange(body) {
  let failure;
  try {
    await adminApi(body);
  } catch (error) {
    failure = error;
  }
  await loadAdmin();
  // Перерисовываем всегда: если сохранить не вышло, вернётся прежнее значение
  if (adminPassword) renderSection(adminSection);
  if (failure) adminFailed(failure);
  return !failure;
}

$('admin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('.btn');
  const password = form.elements.password.value;
  button.disabled = true;
  $('admin-login-error').textContent = '';
  try {
    const { orders } = await adminApi({ action: 'list' }, password);
    adminPassword = password;
    adminOrders = orders;
    adminSection = 'orders';
    sessionStorage.setItem('admin-password', password);
    form.reset();
    $('admin-error').textContent = '';
    renderAdminAccess();
    renderOrders(true);
  } catch (error) {
    $('admin-login-error').textContent = message(error);
  } finally {
    button.disabled = false;
  }
});

$('admin-switch').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  adminSection = button.dataset.section;
  $('admin-error').textContent = '';
  renderAdminAccess();
  loadAdmin(true);
});

$('admin-list').addEventListener('change', (event) => {
  if (!event.target.matches('.status')) return;
  const id = Number(event.target.closest('.order').dataset.id);
  adminChange({ action: 'status', id, status: event.target.value });
});

$('admin-product-list').addEventListener('change', async (event) => {
  const id = Number(event.target.closest('.admin-product').dataset.id);
  const in_stock = event.target.checked;
  if (await adminChange({ action: 'product_update', id, product: { in_stock } })) {
    toast(in_stock ? 'Товар снова в наличии' : 'Отмечено: нет в наличии');
  }
});

$('user-search').addEventListener('input', () => renderUsers());

$('reset-close').addEventListener('click', () => $('reset-dialog').close());
// Закрытое окно не хранит ссылку на странице
$('reset-dialog').addEventListener('close', () => {
  $('reset-url').value = '';
  $('reset-whatsapp').removeAttribute('href');
});
$('reset-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('reset-url').value);
    $('reset-copy').textContent = 'Скопировано ✓';
  } catch {
    $('reset-url').select();
    $('reset-copy').textContent = 'Скопируйте вручную';
  }
});

$('search').addEventListener('input', () => renderOrders());
$('filter').addEventListener('change', () => renderOrders(true));
$('admin-refresh').addEventListener('click', () => loadAdmin(true));
$('admin-logout').addEventListener('click', () => adminLogout());

// ----- Окно товара -----

const productForm = $('product-form');
let editingId = null; // null — добавляем новый товар

function markPhoto() {
  const url = productForm.elements.image_url.value.trim();
  $('gallery').querySelectorAll('button').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.url === url);
  });
}

$('gallery').replaceChildren(...PHOTOS.map((url) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.url = url;
  button.setAttribute('aria-label', 'Фото ' + url.slice(7, -4));
  showPicture(button, url);
  button.addEventListener('click', () => {
    productForm.elements.image_url.value = url;
    markPhoto();
  });
  return button;
}));

productForm.elements.image_url.addEventListener('input', markPhoto);

function openEditor(product) {
  editingId = product?.id ?? null;
  productForm.reset();
  const fields = productForm.elements;
  fields.name.value = product?.name || '';
  fields.description.value = product?.description || '';
  fields.price.value = product?.price || '';
  fields.in_stock.checked = product ? product.in_stock : true;
  fields.image_url.value = product?.image_url || '';
  $('editor-title').textContent = product ? 'Изменить товар' : 'Новый товар';
  $('editor-error').textContent = '';
  markPhoto();
  $('editor').showModal();
}

$('add-product').addEventListener('click', () => openEditor(null));
$('editor-cancel').addEventListener('click', () => $('editor').close());

productForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = productForm.querySelector('[type="submit"]');
  if (button.disabled) return;
  const fields = productForm.elements;
  const product = {
    name: fields.name.value.trim(),
    description: fields.description.value.trim(),
    price: Number(fields.price.value),
    image_url: fields.image_url.value.trim(),
    in_stock: fields.in_stock.checked,
  };
  const body = editingId === null
    ? { action: 'product_create', product }
    : { action: 'product_update', id: editingId, product };

  button.disabled = true;
  $('editor-error').textContent = '';
  try {
    await adminApi(body);
    $('editor').close();
    toast(editingId === null ? 'Товар добавлен' : 'Товар сохранён');
    loadAdmin();
  } catch (error) {
    if (error.code === 'wrong_password') adminLogout(message(error));
    // Ответ мог потеряться: просим проверить список, прежде чем добавлять повторно
    else if (error.code === 'network') {
      $('editor-error').textContent = 'Нет ответа от сервера. Проверьте список товаров, прежде чем сохранять ещё раз.';
      loadAdmin();
    } else $('editor-error').textContent = message(error);
  } finally {
    button.disabled = false;
  }
});

// ===== Проверка полей =====

// Такая же проверка телефона есть в lib/validate.js
function looksLikePhone(phone) {
  const plain = phone.replace(/\((\d+)\)/, '$1');
  const digits = plain.replace(/\D/g, '').length;
  return phone.length <= 20 && /^\+?\d(?:[ -]*\d)*$/.test(plain) && digits >= 10 && digits <= 15;
}

document.querySelectorAll('input[type="tel"]').forEach((input) => {
  input.addEventListener('input', () => {
    const ok = !input.value || looksLikePhone(input.value.trim());
    input.setCustomValidity(ok ? '' : 'Введите номер телефона, например +7 700 000 00 00');
  });
});

// Поле с ошибкой «трясётся»
document.addEventListener('invalid', (event) => event.target.classList.add('shake'), true);
document.addEventListener('animationend', (event) => event.target.classList.remove('shake'));

// ===== Переключение разделов =====

const VIEWS = ['catalog', 'cart', 'orders', 'account', 'reset', 'admin'];

function currentView() {
  const name = location.hash.slice(1).split('=')[0]; // #reset=ключ → reset
  return VIEWS.includes(name) ? name : 'catalog';
}

function showView() {
  const name = currentView();
  document.body.dataset.view = name; // по нему стили выбирают фон и вид шапки
  document.querySelectorAll('main > .view').forEach((view) => {
    view.hidden = view.dataset.view !== name;
  });
  document.querySelectorAll('.tabs a').forEach((link) => {
    if (link.dataset.view === name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  markScrolled();
  $('payment').close();

  if (name !== 'account') {
    accountNote = '';
    returnTo = '';
    $('account-error').textContent = '';
  }
  if (name !== 'cart') {
    $('order-success').hidden = true;
    $('cart-content').hidden = false;
    $('order-error').replaceChildren();
  }

  if (name === 'catalog') loadProducts();
  if (name === 'cart' && !sendingOrder) {
    renderCart();
    if (state.user) loadCart();
    else loadProducts(); // свежие цены для корзины без входа
  }
  if (name === 'orders') loadOrders();
  if (name === 'account') renderAccount();
  if (name === 'reset') {
    $('reset-form').hidden = !resetToken();
    $('reset-error').textContent = resetToken() ? '' : MESSAGES.reset_invalid;
  }
  if (name === 'admin') {
    renderAdminAccess();
    if (adminPassword) loadAdmin(true);
  }
}

// Поверх фото шапка прозрачная, а после прокрутки получает фон
const markScrolled = () => $('top').classList.toggle('scrolled', window.scrollY > 24);
window.addEventListener('scroll', markScrolled, { passive: true });

// Статусы и новые заказы подгружаются раз в 30 секунд, пока раздел на экране
setInterval(() => {
  if (document.hidden) return;
  if (currentView() === 'orders') loadOrders();
  // Не обновляем список, пока открыт выбор статуса или окно
  const busy = document.activeElement.matches('.status') || $('editor').open || $('reset-dialog').open;
  if (currentView() === 'admin' && adminPassword && !busy) loadAdmin();
}, 30000);

async function start() {
  document.querySelectorAll('[data-phone], #forgot-phone').forEach((link) => {
    link.textContent = SHOP_PHONE;
    link.href = 'tel:' + SHOP_PHONE.replace(/\s/g, '');
  });
  window.addEventListener('hashchange', showView);
  renderAdminAccess();
  renderCart();
  showView();

  let user = null;
  try {
    ({ user } = await api('/api/auth', { action: 'me' }));
  } catch (error) {
    if (currentView() !== 'catalog') toast(message(error));
  }
  state.ready = true;
  // Если покупатель успел войти, пока шла проверка, не затираем это
  setUser(state.user || user);
  if (state.user) loadCart();
  if (currentView() === 'orders') loadOrders();
}

start();
