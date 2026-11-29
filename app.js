// Фронтенд магазина. Все данные проверяет и хранит сервер (папка api).

const SHOP_PHONE = '+7 777 123 45 67';

const STATUSES = {
  new: 'Новый',
  progress: 'В работе',
  shipped: 'Отправлен',
  done: 'Выполнен',
  cancelled: 'Отменён',
};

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
  not_found: 'Заказ не найден.',
  network: 'Не удалось связаться с сервером.',
};

const $ = (id) => document.getElementById(id);
const clone = (id) => $(id).content.firstElementChild.cloneNode(true);
const money = (value) => new Intl.NumberFormat('ru-RU').format(value) + ' ₸';
const message = (error) => MESSAGES[error.code] || 'Что-то пошло не так.';

const state = {
  ready: false, // уже известно, вошёл ли покупатель
  user: null,
  cart: [],
  cartLoaded: false,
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

function setUser(user) {
  const changed = state.user?.id !== user?.id;
  state.user = user;
  if (changed) {
    state.cart = [];
    state.cartLoaded = false;
    ordersShown = '';
    $('orders-list').replaceChildren();
    $('order-form').reset();
    $('order-form').elements.phone.setCustomValidity('');
    $('order-error').replaceChildren();
    $('order-success').hidden = true;
    $('cart-content').hidden = false;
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

// ===== Каталог =====

let catalogShown = '';

async function loadProducts() {
  if (!catalogShown) $('catalog-message').textContent = 'Загрузка…';
  try {
    const { products } = await api('/api/products');
    $('catalog-message').textContent = products.length ? '' : 'Товаров пока нет';
    const json = JSON.stringify(products);
    if (json === catalogShown) return;
    catalogShown = json;
    $('products').replaceChildren(...products.map(productCard));
  } catch (error) {
    $('catalog-message').textContent = `Не удалось загрузить каталог. ${message(error)}`;
  }
}

function productCard(product, index) {
  const item = clone('product-template');
  item.style.animationDelay = Math.min(index, 10) * 0.06 + 's';
  item.querySelector('h2').textContent = product.name;
  item.querySelector('p').textContent = product.description;
  item.querySelector('.price').textContent = money(product.price);

  if (product.image_url.startsWith('https://')) {
    const image = document.createElement('img');
    image.src = product.image_url;
    image.alt = '';
    image.onerror = () => image.replaceWith('☕');
    item.querySelector('.picture').replaceChildren(image);
  }

  const button = item.querySelector('button');
  button.textContent = product.in_stock ? 'В корзину' : 'Нет в наличии';
  button.disabled = !product.in_stock;
  button.addEventListener('click', async () => {
    if (!state.user) {
      askToLogin('Войдите или зарегистрируйтесь, чтобы добавить товар в корзину.');
      return;
    }
    button.disabled = true;
    if (await changeQuantity(product.id, 1)) toast('Добавлено в корзину');
    button.disabled = false;
  });
  return item;
}

// ===== Корзина =====

// Запросы корзины идут по очереди, чтобы быстрые клики не перебивали друг друга
let cartQueue = Promise.resolve(true);

function queueCart(makeRequest) {
  const owner = state.user?.id;
  const same = () => owner && state.user?.id === owner;

  cartQueue = cartQueue.then(async () => {
    if (!same()) return false;
    try {
      // Перед изменением нужно знать, что уже лежит в корзине
      if (makeRequest && !state.cartLoaded) await updateCart({ action: 'list' }, same);
      await updateCart(makeRequest ? makeRequest() : { action: 'list' }, same);
      return true;
    } catch (error) {
      if (same() && !sessionExpired(error)) {
        toast(message(error));
        if (!state.cartLoaded) $('cart-message').textContent = message(error);
        if (error.code === 'unavailable') loadProducts();
      }
      return false;
    }
  });
  return cartQueue;
}

async function updateCart(body, same) {
  const { items } = await api('/api/cart', body);
  if (!same()) return;
  state.cart = items;
  state.cartLoaded = true;
  renderCart();
}

// Загружает свежую корзину с сервера
const loadCart = () => queueCart(null);

// step = 0 убирает товар из корзины
function changeQuantity(productId, step) {
  return queueCart(() => {
    const current = state.cart.find((i) => i.product_id === productId)?.quantity || 0;
    const quantity = step === 0 ? 0 : Math.min(99, Math.max(0, current + step));
    return { action: 'set', product_id: productId, quantity };
  });
}

const cartTotal = () => state.cart.reduce((sum, i) => sum + i.price * i.quantity, 0);

let sendingOrder = false;

function renderCart() {
  const count = state.cart.reduce((sum, i) => sum + i.quantity, 0);
  $('cart-count').textContent = count;
  $('cart-count').hidden = count === 0;

  if (!state.ready) $('cart-message').textContent = 'Загрузка…';
  else if (!state.user) loginPrompt($('cart-message'), 'чтобы пользоваться корзиной');
  else if (!state.cartLoaded) $('cart-message').textContent = 'Загрузка…';
  else if (!state.cart.length) $('cart-message').textContent = 'Корзина пуста';
  else $('cart-message').textContent = '';

  $('cart-list').replaceChildren(...state.cart.map((product) => {
    const item = clone('cart-template');
    item.classList.toggle('unavailable', !product.in_stock);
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

  $('checkout').hidden = state.cart.length === 0;
  $('cart-total').textContent = money(cartTotal());
  $('order-button').disabled = sendingOrder || state.cart.some((i) => !i.in_stock);
  $('order-button').textContent = sendingOrder ? 'Оформляем…' : 'Оформить заказ';
}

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
    const { order_id } = await api('/api/orders', {
      action: 'create',
      phone,
      address,
      expected_total: cartTotal(),
    });
    if (state.user?.id !== owner) return;
    state.cart = [];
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

// ===== Вход и регистрация =====

let accountMode = 'login';
let accountNote = '';

function renderAccount() {
  $('guest').hidden = Boolean(state.user);
  $('profile').hidden = !state.user;
  $('account-note').textContent = accountNote;
  $('login-form').hidden = accountMode !== 'login';
  $('register-form').hidden = accountMode !== 'register';
  document.querySelectorAll('.switch button').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.mode === accountMode);
  });
  if (state.user) {
    $('profile-name').textContent = state.user.name;
    $('profile-info').textContent = `${state.user.email} · ${state.user.phone}`;
  }
}

function askToLogin(note) {
  accountNote = note;
  $('account-error').textContent = '';
  renderAccount();
  location.hash = 'account';
}

document.querySelector('.switch').addEventListener('click', (event) => {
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
      form.reset();
      accountNote = '';
      setUser(user);
      loadCart();
      location.hash = 'catalog';
      toast(`Здравствуйте, ${user.name}!`);
    } catch (error) {
      $('account-error').textContent = message(error);
    } finally {
      button.disabled = false;
    }
  });
}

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
let adminOrders = [];
let adminRequest = 0; // номер последней загрузки, чтобы не показать устаревший ответ

const adminApi = (body, password = adminPassword) => api('/api/admin', { ...body, password });

$('filter').append(...Object.entries(STATUSES).map(([value, label]) => new Option(label, value)));

function renderAdminAccess() {
  $('admin-login').hidden = Boolean(adminPassword);
  $('admin-panel').hidden = !adminPassword;
  $('admin-tab').hidden = !adminPassword;
}

function renderAdmin(animate = false) {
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
    if (animate) {
      item.classList.add('enter');
      item.style.animationDelay = Math.min(index, 10) * 0.06 + 's';
    }
    return item;
  }));
  $('admin-message').textContent = visible.length ? '' : adminOrders.length ? 'Ничего не найдено' : 'Заказов пока нет';
}

function adminLogout(text = '') {
  adminPassword = '';
  adminOrders = [];
  adminRequest++;
  sessionStorage.removeItem('admin-password');
  $('admin-list').replaceChildren();
  $('admin-login-error').textContent = text;
  renderAdminAccess();
}

function adminFailed(error) {
  if (error.code === 'wrong_password') adminLogout(message(error));
  else $('admin-error').textContent = message(error);
}

async function loadAdmin(animate = false) {
  const number = ++adminRequest;
  try {
    const { orders } = await adminApi({ action: 'list' });
    if (number !== adminRequest) return;
    $('admin-error').textContent = '';
    const changed = JSON.stringify(orders) !== JSON.stringify(adminOrders);
    adminOrders = orders;
    if (changed || animate) renderAdmin(animate);
  } catch (error) {
    if (number === adminRequest) adminFailed(error);
  }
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
    sessionStorage.setItem('admin-password', password);
    form.reset();
    $('admin-error').textContent = '';
    renderAdminAccess();
    renderAdmin(true);
  } catch (error) {
    $('admin-login-error').textContent = message(error);
  } finally {
    button.disabled = false;
  }
});

$('admin-list').addEventListener('change', async (event) => {
  if (!event.target.matches('.status')) return;
  const id = Number(event.target.closest('.order').dataset.id);
  let failure;
  try {
    await adminApi({ action: 'status', id, status: event.target.value });
  } catch (error) {
    failure = error;
  }
  await loadAdmin();
  renderAdmin(); // возвращаем прежний статус, если сохранить не вышло
  if (failure) adminFailed(failure);
});

$('search').addEventListener('input', () => renderAdmin());
$('filter').addEventListener('change', () => renderAdmin(true));
$('admin-refresh').addEventListener('click', () => loadAdmin(true));
$('admin-logout').addEventListener('click', () => adminLogout());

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

const VIEWS = ['catalog', 'cart', 'orders', 'account', 'admin'];
const currentView = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'catalog');

function showView() {
  const name = currentView();
  document.querySelectorAll('main > .view').forEach((view) => {
    view.hidden = view.dataset.view !== name;
  });
  document.querySelectorAll('.tabs a').forEach((link) => {
    if (link.dataset.view === name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);

  if (name !== 'account') {
    accountNote = '';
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
  }
  if (name === 'orders') loadOrders();
  if (name === 'account') renderAccount();
  if (name === 'admin') {
    renderAdminAccess();
    if (adminPassword) loadAdmin(true);
  }
}

// Статусы и новые заказы подгружаются раз в 30 секунд, пока раздел на экране
setInterval(() => {
  if (document.hidden) return;
  if (currentView() === 'orders') loadOrders();
  const choosing = document.activeElement.matches('.status'); // открыт выбор статуса
  if (currentView() === 'admin' && adminPassword && !choosing) loadAdmin();
}, 30000);

async function start() {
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
