// All page layouts. Every text has an English and an Arabic version: T('English', 'Arabic').
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => Number(n).toFixed(0).replace(/\.00$/, '');

function makeCtx(lang, path, user, role, cartCount) {
  const ar = lang === 'ar';
  const T = (en, arabic) => (ar ? arabic : en);
  const link = (p) => (ar ? '/ar' + (p === '/' ? '' : p) : p) || '/';
  const egp = (n) => T('EGP ', '') + money(n) + T('', ' ج.م');
  const time = (d) => {
    if (!d) return '';
    d = new Date(d);
    let h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
    const pm = h >= 12; h = h % 12 || 12;
    return h + ':' + m + ' ' + (ar ? (pm ? 'م' : 'ص') : (pm ? 'PM' : 'AM'));
  };
  const day = (d) => {
    d = new Date(d);
    const mon = ar ? ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
      : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return d.getDate() + ' ' + mon[d.getMonth()];
  };
  const status = (s) => ({
    PLACED: T('Placed', 'تم الطلب'), CONFIRMED: T('Confirmed', 'تم القبول'), PREPARING: T('Preparing', 'قيد التحضير'),
    OUT_FOR_DELIVERY: T('On the way', 'في الطريق'), DELIVERED: T('Delivered', 'تم التوصيل'), CANCELLED: T('Cancelled', 'ملغي'),
    READY: T('Ready for pickup', 'جاهز للاستلام'), WAITING: T('Waiting', 'في الانتظار'), ACCEPTED: T('Driver accepted', 'السائق قبل الطلب'),
    ON_THE_WAY: T('On the way', 'في الطريق'), PAID: T('Paid', 'مدفوع'), PENDING: T('Pending', 'قيد الانتظار'), REFUNDED: T('Refunded', 'تم الاسترداد')
  }[s] || s);
  const vehicle = (v) => ({ BICYCLE: T('Bicycle', 'عجلة'), MOTORBIKE: T('Motorbike', 'موتوسيكل'), CAR: T('Car', 'عربية') }[v] || v);
  const pick = (row, en, arName) => (ar ? row[arName] : row[en]);
  return { vehicle, lang, ar, T, link, egp, time, day, status, pick, path, user, role, cartCount: cartCount || 0 };
}

// role = which part of the system this page belongs to
function layout(c, o) {
  const T = c.T, L = c.link, role = o.area;
  const names = { customer: T('Customer site', 'موقع العميل'), restaurant: T('Restaurant portal', 'بوابة المطعم'), driver: T('Driver portal', 'بوابة السائق'), admin: T('Admin portal', 'بوابة المسؤول') };
  const base = { customer: '', restaurant: '/restaurant', driver: '/driver', admin: '/admin' }[role];
  let menu = '';
  const cur = (k) => (o.active === k ? ' class="current"' : '');
  if (role === 'customer') {
    menu = `<a href="${L('/')}"${cur('home')}>${T('Stores', 'المتاجر')}</a>
      <a href="${L('/cart')}"${cur('cart')}>${T('Cart', 'السلة')}${c.cartCount ? ' (' + c.cartCount + ')' : ''}</a>
      <a href="${L('/orders')}"${cur('orders')}>${T('My Orders', 'طلباتي')}</a>` +
      (c.user ? '' : `<a href="${L('/register')}"${cur('register')}>${T('Register', 'تسجيل')}</a><a href="${L('/login')}"${cur('login')}>${T('Login', 'دخول')}</a>`);
  } else if (c.user && c.role === role.toUpperCase()) {
    if (role === 'restaurant') menu = `<a href="${L('/restaurant')}"${cur('orders')}>${T('Orders', 'الطلبات')}</a><a href="${L('/restaurant/menu')}"${cur('menu')}>${T('Menu', 'المنيو')}</a>`;
    if (role === 'driver') menu = `<a href="${L('/driver')}"${cur('deliveries')}>${T('Deliveries', 'التوصيلات')}</a>`;
    if (role === 'admin') menu = `<a href="${L('/admin')}"${cur('users')}>${T('Users & Restaurants', 'المستخدمون والمطاعم')}</a><a href="${L('/admin/reports')}"${cur('reports')}>${T('Reports', 'التقارير')}</a>`;
  }
  const who = c.user
    ? `<span style="margin-${c.ar ? 'right' : 'left'}:14px">${esc(c.user.name)} (ID ${c.user.userid}) <form method="post" action="${L(base + '/logout')}" style="display:inline"><button class="button small grey" type="submit">${T('Logout', 'خروج')}</button></form></span>`
    : '';
  const other = c.ar ? c.path : '/ar' + (c.path === '/' ? '' : c.path);
  const switchTo = c.ar ? `<b>عربي</b> | <a class="lang-switch" href="${esc(c.path || '/')}">English</a>` : `<b>EN</b> | <a class="lang-switch" href="${esc(other)}">عربي</a>`;
  return `<!DOCTYPE html>
<html lang="${c.lang}" dir="${c.ar ? 'rtl' : 'ltr'}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)} - ${T('Talabat', 'طلبات')}</title>
<link rel="stylesheet" href="/css/style.css">${c.ar ? '<link rel="stylesheet" href="/css/rtl.css">' : ''}
</head>
<body>
<div class="role-bar"><div class="container">${T('You are in the', 'أنت الآن في')} <b>${names[role]}</b>
  ${who}<span class="lang-box">${switchTo}</span></div></div>
<header class="site-header"><div class="container">
  <a class="logo" href="${L(base || '/')}">${T('talabat', 'طلبات')}</a>
  <nav class="menu">${menu}</nav></div></header>
${o.hero || ''}
${o.title && !o.hero ? `<section class="page-title"><div class="container"><h1>${esc(o.title)}</h1>${o.sub ? '<p>' + esc(o.sub) + '</p>' : ''}</div></section>` : ''}
<main class="container" style="padding-top:20px;padding-bottom:30px">
${o.notice ? `<div class="notice ${o.notice.bad ? 'bad' : 'good'}">${o.notice.text}</div>` : ''}
${o.body}
</main>
<footer class="site-footer"><div class="container">${T('Talabat - food delivery system', 'طلبات - نظام توصيل طعام')}</div></footer>
</body></html>`;
}

// sign-in page used by the four areas (User ID + password)
function loginPage(c, area, o) {
  const T = c.T, L = c.link;
  const base = { customer: '', restaurant: '/restaurant', driver: '/driver', admin: '/admin' }[area];
  const titles = { customer: T('Login', 'تسجيل الدخول'), restaurant: T('Restaurant login', 'دخول المطعم'), driver: T('Driver login', 'دخول السائق'), admin: T('Admin login', 'دخول المسؤول') };
  const roleName = { CUSTOMER: T('Customer', 'عميل'), RESTAURANT: T('Restaurant', 'مطعم'), DRIVER: T('Driver', 'سائق'), ADMIN: T('Admin', 'مسؤول') };
  const demo = o.demo && o.demo.length ? `<div class="notice"><b>${T('Demo accounts', 'حسابات تجريبية')}</b> (${T('same password for all', 'نفس كلمة المرور للكل')}: <b>demo1234</b>)<br>${o.demo.map((d) => `${roleName[d.role]}: <b>${d.id}</b> (${esc(d.name)})`).join('<br>')}</div>` : '';
  const body = `${demo}
<form class="box" method="post" action="${L(base + '/login')}" style="max-width:420px">
  <input type="hidden" name="next" value="${esc(o.next || '')}">
  <div class="field"><label for="uid">${T('User ID', 'رقم المستخدم')}</label><input type="number" id="uid" name="uid" required value="${esc(o.uid || '')}"></div>
  <div class="field"><label for="pw">${T('Password', 'كلمة المرور')}</label><input type="password" id="pw" name="pw" required></div>
  <button class="button" type="submit">${T('Login', 'دخول')}</button>
  <p class="small-text" style="margin-top:12px">${T('New here?', 'جديد هنا؟')} <a href="${L('/register')}"><u>${T('Register', 'سجّل حساب')}</u></a> &nbsp;|&nbsp; ${T('New driver?', 'سائق جديد؟')} <a href="${L('/driver/register')}"><u>${T('Sign up', 'سجّل')}</u></a> &nbsp;|&nbsp; ${T('Restaurant owner?', 'صاحب مطعم؟')} <a href="${L('/restaurant/register')}"><u>${T('Sign up', 'سجّل')}</u></a></p>
</form>`;
  return layout(c, { area, title: titles[area], body, notice: o.error ? { bad: true, text: esc(o.error) } : null, active: 'login' });
}
module.exports = { esc, money, makeCtx, layout, loginPage };
