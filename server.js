// Talabat web server: customer site + restaurant, driver and admin portals.
// Plain Node.js (no framework). Pages come from views.js, data from PostgreSQL (db.js).
const http = require('http');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { seed } = require('./seed');
const { checkPassword, hashPassword, makeSession, readSession } = require('./auth');
const { esc, makeCtx, layout, loginPage } = require('./views');

const PORT = process.env.PORT || 3000;
const DEMO_KEY = process.env.DEMO_KEY || ''; // demo passwords are shown only on /login?demo=KEY (any value when DEMO_KEY is empty)
const COOKIE = { CUSTOMER: 's_customer', RESTAURANT: 's_restaurant', DRIVER: 's_driver', ADMIN: 's_admin' };
const DEMO_ACCOUNTS = { CUSTOMER: 1, RESTAURANT: 7, DRIVER: 5, ADMIN: 4 };
const AREA_BASE = { CUSTOMER: '', RESTAURANT: '/restaurant', DRIVER: '/driver', ADMIN: '/admin' };

// ---------- small helpers ----------
const nowCairo = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
const parseCookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim(), decodeURIComponent(p.slice(i + 1).trim())]; }));
const send = (res, code, html, headers) => { res.writeHead(code, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, headers || {})); res.end(html); };
const redirect = (res, to, cookies) => { const h = { Location: to }; if (cookies) h['Set-Cookie'] = cookies; res.writeHead(303, h); res.end(); };
const cookieStr = (name, value, secure, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}; Max-Age=${maxAge}`;
function readBody(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (x) => { d += x; if (d.length > 100000) req.destroy(); });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(d))));
  });
}
async function roleOf(uid) {
  if ((await db.query('SELECT 1 AS x FROM Admins WHERE userID=$1', [uid])).length) return 'ADMIN';
  if ((await db.query('SELECT 1 AS x FROM DeliveryDrivers WHERE userID=$1 AND approved=TRUE', [uid])).length) return 'DRIVER';
  if ((await db.query('SELECT 1 AS x FROM Restaurants WHERE ownerID=$1 AND approved=TRUE', [uid])).length) return 'RESTAURANT';
  if ((await db.query('SELECT 1 AS x FROM Customers WHERE userID=$1', [uid])).length) return 'CUSTOMER';
  return null;
}
// cart cookie looks like "3:12-2,13-1" = restaurant 3, item 12 x2, item 13 x1
function readCart(cookies) {
  const m = /^(\d+):([\d,-]*)$/.exec(cookies.cart || '');
  const cart = { r: 0, items: {} };
  if (!m) return cart;
  cart.r = Number(m[1]);
  m[2].split(',').filter(Boolean).forEach((p) => { const [i, q] = p.split('-').map(Number); if (i && q > 0) cart.items[i] = Math.min(q, 20); });
  return cart;
}
const writeCart = (cart, secure) => cookieStr('cart', Object.keys(cart.items).length ? cart.r + ':' + Object.entries(cart.items).map(([i, q]) => i + '-' + q).join(',') : '', secure, Object.keys(cart.items).length ? 86400 : 0);
async function cartDetails(cart) {
  const rows = [];
  for (const [id, qty] of Object.entries(cart.items)) {
    const r = (await db.query('SELECT mi.itemID, mi.name, mi.nameAr, mi.price, mi.availability, m.restaurantID FROM MenuItems mi JOIN Menus m ON m.menuID=mi.menuID WHERE mi.itemID=$1', [Number(id)]))[0];
    if (r && r.restaurantid === cart.r) rows.push({ ...r, qty });
  }
  return rows;
}
const failures = {}; // sign-in attempts per address (simple protection against guessing)
function tooMany(ip) { const f = failures[ip] || []; return f.filter((t) => Date.now() - t < 600000).length >= 10; }

// ---------- the server ----------
// where the driver says he is (stored as a code in Deliveries.currentLocation, shown in English or Arabic)
const LOCATIONS = [['AT_RESTAURANT', 'At the restaurant', 'عند المطعم'], ['LEFT_RESTAURANT', 'Left the restaurant', 'خرجت من المطعم'], ['NEAR_YOU', 'Near your street', 'قريب من شارعك'], ['ARRIVED', 'Arrived at your door', 'وصلت قدام بيتك']];

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
  // static files
  if (p.startsWith('/css/') || p.startsWith('/images/')) {
    const f = path.join(__dirname, 'public', p);
    if (f.startsWith(path.join(__dirname, 'public')) && fs.existsSync(f)) {
      const ext = path.extname(f);
      res.writeHead(200, { 'Content-Type': { '.css': 'text/css', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
      return res.end(fs.readFileSync(f));
    }
    return send(res, 404, 'Not found');
  }
  if (p === '/health') return send(res, 200, 'ok');

  let lang = 'en';
  if (p === '/ar' || p.startsWith('/ar/')) { lang = 'ar'; p = p.slice(3) || '/'; }
  const secure = (req.headers['x-forwarded-proto'] || '') === 'https';
  const cookies = parseCookies(req);
  const area = p.startsWith('/restaurant') ? 'RESTAURANT' : p.startsWith('/driver') ? 'DRIVER' : p.startsWith('/admin') ? 'ADMIN' : 'CUSTOMER';
  const sub = p.slice(AREA_BASE[area].length) || '/'; // path inside the area
  const body = req.method === 'POST' ? await readBody(req) : {};

  // who is logged in for this area (each area has its own cookie)
  let user = null;
  const uid = readSession(cookies[COOKIE[area]]);
  if (uid) {
    const u = (await db.query('SELECT userID, name FROM Users WHERE userID=$1', [uid]))[0];
    if (u && (await roleOf(uid)) === area) user = u;
  }
  const cart = readCart(cookies);
  const c = makeCtx(lang, p === '/' && lang === 'ar' ? '/' : (lang === 'ar' ? p : p) + (url.search || ''), user, area, Object.values(cart.items).reduce((a, b) => a + b, 0));
  c.path = p; // for the language switch (without query)
  const L = c.link, T = c.T;
  const lowerArea = area.toLowerCase();
  const page = (o) => send(res, 200, layout(c, Object.assign({ area: lowerArea }, o)));

  // ----- login / logout (same code for the four areas) -----
  if (sub === '/login') {
    // one login page for everybody: the role of the User ID decides which area opens
    if (area !== 'CUSTOMER' && req.method === 'GET') return redirect(res, L('/login') + (url.search || ''));
    const demoOn = !DEMO_KEY || url.searchParams.get('demo') === DEMO_KEY;
    const demo = [];
    if (demoOn) {
      for (const r of ['CUSTOMER', 'RESTAURANT', 'DRIVER', 'ADMIN']) {
        if (r === 'ADMIN' && (process.env.ADMIN_PASSWORD || process.env.DATABASE_URL)) continue; // never show an admin password on a real host
        const du = (await db.query('SELECT name FROM Users WHERE userID=$1', [DEMO_ACCOUNTS[r]]))[0];
        if (du) demo.push({ role: r, id: DEMO_ACCOUNTS[r], pw: 'demo1234', name: du.name });
      }
    }
    // the host's proxy sets cf-connecting-ip itself; otherwise take the LAST x-forwarded-for entry (the first one can be faked by the client)
    const ip = req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || '';
    if (req.method === 'POST') {
      const id = Number(body.uid);
      if (tooMany(ip)) return send(res, 429, layout(c, { area: lowerArea, title: T('Too many tries', 'محاولات كثيرة'), body: `<p>${T('Please wait 10 minutes and try again.', 'من فضلك انتظر 10 دقائق وحاول مرة تانية.')}</p>` }));
      const u = id ? (await db.query('SELECT userID, password FROM Users WHERE userID=$1', [id]))[0] : null;
      if (u && checkPassword(body.pw || '', u.password)) {
        const role = await roleOf(id);
        if (role) {
          const base = AREA_BASE[role];
          const next = body.next && body.next.startsWith('/') && !body.next.startsWith('//') && !/[\\\x00-\x1f]/.test(body.next) && !body.next.startsWith('/ar') && (base ? body.next.startsWith(base) : !/^\/(restaurant|driver|admin)/.test(body.next)) ? body.next : L(base || '/');
          return redirect(res, next, cookieStr(COOKIE[role], makeSession(id), secure, 8 * 3600));
        }
        const pending = (await db.query('SELECT 1 AS x FROM DeliveryDrivers WHERE userID=$1 AND approved=FALSE UNION SELECT 1 AS x FROM Restaurants WHERE ownerID=$1 AND approved=FALSE', [id])).length;
        (failures[ip] = failures[ip] || []).push(Date.now());
        if (pending) return send(res, 403, loginPage(c, 'customer', { demo, error: T('Your account is waiting for admin approval.', 'حسابك في انتظار موافقة المسؤول.') }));
        return send(res, 403, loginPage(c, 'customer', { demo, error: T('This account has no access.', 'الحساب ده ملوش صلاحية.') }));
      }
      (failures[ip] = failures[ip] || []).push(Date.now());
      return send(res, 401, loginPage(c, 'customer', { demo, uid: body.uid, error: T('Wrong User ID or password.', 'رقم المستخدم أو كلمة المرور غلط.') }));
    }
    return send(res, 200, loginPage(c, 'customer', { demo, next: url.searchParams.get('next') }));
  }
  if (sub === '/logout' && req.method === 'POST') return redirect(res, L(area === 'CUSTOMER' ? '/' : '/login'), cookieStr(COOKIE[area], '', secure, 0));

  // restaurant sign-up (public). The admin must approve it before the restaurant is shown to customers.
  if (area === 'RESTAURANT' && sub === '/register') {
    const TYPES = [['Restaurant', 'مطعم', 'burger'], ['Fast food', 'وجبات سريعة', 'burger'], ['Pizza', 'بيتزا', 'pizza'], ['Chicken', 'فراخ', 'chicken'], ['Egyptian food', 'أكل مصري', 'koshari'], ['Shawarma', 'شاورما', 'shawarma']];
    const form = (err, b) => send(res, 200, layout(c, { area: 'restaurant', title: T('Restaurant sign-up', 'تسجيل مطعم'), notice: err ? { bad: true, text: esc(err) } : null, body: `<p class="small-text">${T('Use case: Register (restaurant owner)', 'حالة الاستخدام: تسجيل (صاحب مطعم)')}</p>
      <form class="box" method="post" action="${L('/restaurant/register')}" style="max-width:480px">
        <div class="field"><label>${T('Owner name', 'اسم صاحب المطعم')}</label><input type="text" name="owner" required value="${esc(b.owner)}"></div>
        <div class="field"><label>${T('Restaurant or brand name', 'اسم المطعم أو البراند')}</label><input type="text" name="name" required value="${esc(b.name)}"></div>
        <div class="field"><label>${T('Name in Arabic (optional)', 'الاسم بالعربي (اختياري)')}</label><input type="text" name="nameAr" value="${esc(b.nameAr)}"></div>
        <div class="field"><label>${T('Type', 'النوع')}</label><select name="type">${TYPES.map((x, i) => `<option value="${i}"${String(b.type) === String(i) ? ' selected' : ''}>${T(x[0], x[1])}</option>`).join('')}</select></div>
        <div class="field"><label>${T('Area / address', 'المنطقة / العنوان')}</label><input type="text" name="location" required value="${esc(b.location)}"></div>
        <div class="field"><label>${T('Delivery fee (EGP)', 'رسوم التوصيل (جنيه)')}</label><input type="number" name="fee" min="0" max="500" value="${esc(b.fee || '20')}" required></div>
        <div class="field"><label>${T('Password (at least 6 characters)', 'كلمة المرور (6 حروف على الأقل)')}</label><input type="password" name="pw" required minlength="6"></div>
        <button class="button" type="submit">${T('Sign up', 'سجّل')}</button></form>` }));
    if (req.method !== 'POST') return form(null, {});
    const b = body, tp = TYPES[Number(b.type)], fee = Number(b.fee);
    if (!b.owner || !b.name || !b.location || !tp || !(fee >= 0 && fee <= 500) || (b.pw || '').length < 6) return form(T('Please fill every field (password at least 6 characters).', 'من فضلك املأ كل الخانات (كلمة المرور 6 حروف على الأقل).'), b);
    const id = await db.transaction(async (q) => {
      const n = (await q("SELECT nextval('user_seq') AS n"))[0].n, rid = (await q("SELECT nextval('restaurant_seq') AS n"))[0].n, mid = (await q("SELECT nextval('menu_seq') AS n"))[0].n;
      const loc = b.location.trim().slice(0, 150), nm = b.name.trim().slice(0, 100);
      await q('INSERT INTO Users VALUES ($1,$2,NULL,$3)', [n, b.owner.trim().slice(0, 100), hashPassword(b.pw)]);
      await q('INSERT INTO Restaurants VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,FALSE)', [rid, nm, (b.nameAr || nm).trim().slice(0, 100), tp[0], tp[1], loc, loc, fee, tp[2], n]);
      await q("INSERT INTO Menus VALUES ($1,$2,$3)", [mid, rid, nowCairo()]);
      return n;
    });
    return send(res, 200, layout(c, { area: 'restaurant', title: T('Thank you!', 'شكراً!'), body: `<div class="notice good">${T('Your restaurant was registered. Your User ID is', 'تم تسجيل مطعمك. رقم المستخدم بتاعك')} <b>${id}</b>. ${T('The admin must approve it before customers can see it. After that, log in and add your menu.', 'لازم المسؤول يوافق عليه قبل ما العملاء يشوفوه. بعد كده ادخل وضيف المنيو بتاعك.')}</div><a class="button" href="${L('/login')}">${T('Go to login', 'اذهب للدخول')}</a>` }));
  }

  // driver sign-up (public): name, phone, national ID. The admin must approve before the driver can log in.
  if (area === 'DRIVER' && sub === '/register') {
    const form = (err, b) => send(res, 200, layout(c, { area: 'driver', title: T('Driver sign-up', 'تسجيل سائق'), notice: err ? { bad: true, text: esc(err) } : null, body: `<p class="small-text">${T('Use case: Register', 'حالة الاستخدام: تسجيل')}</p>
      <form class="box" method="post" action="${L('/driver/register')}" style="max-width:480px">
        <div class="field"><label>${T('Full name', 'الاسم بالكامل')}</label><input type="text" name="name" required value="${esc(b.name)}"></div>
        <div class="field"><label>${T('Phone', 'التليفون')}</label><input type="tel" name="phone" required value="${esc(b.phone)}"></div>
        <div class="field"><label>${T('National ID number (14 digits)', 'الرقم القومي (14 رقم)')}</label><input type="text" name="nid" required pattern="[0-9]{14}" maxlength="14" value="${esc(b.nid)}"></div>
        <div class="field"><label>${T('Vehicle type', 'نوع المركبة')}</label>${[['MOTORBIKE', 'Motorbike', 'موتوسيكل'], ['BICYCLE', 'Bicycle', 'عجلة'], ['CAR', 'Car', 'عربية']].map((x, i) => `<label class="choice"><input type="radio" name="vehicle" value="${x[0]}"${(b.vehicle ? b.vehicle === x[0] : i === 0) ? ' checked' : ''}> ${T(x[1], x[2])}</label>`).join('')}</div>
        <div class="field"><label>${T('Password (at least 6 characters)', 'كلمة المرور (6 حروف على الأقل)')}</label><input type="password" name="pw" required minlength="6"></div>
        <p class="small-text">${T('Your details are kept by the company in case a delivery problem happens.', 'بياناتك بتتحفظ عند الشركة لو حصلت مشكلة في أي توصيلة.')}</p>
        <button class="button" type="submit">${T('Sign up', 'سجّل')}</button></form>` }));
    if (req.method !== 'POST') return form(null, {});
    const b = body;
    if (!b.name || !b.phone || !/^\d{14}$/.test(b.nid || '') || !['BICYCLE', 'MOTORBIKE', 'CAR'].includes(b.vehicle) || (b.pw || '').length < 6) return form(T('Please fill every field (national ID must be 14 digits, choose a vehicle, password at least 6 characters).', 'من فضلك املا كل الخانات (الرقم القومي 14 رقم، واختار المركبة، وكلمة المرور 6 حروف على الأقل).'), b);
    const id = await db.transaction(async (q) => {
      const n = (await q("SELECT nextval('user_seq') AS n"))[0].n, dn = (await q("SELECT nextval('driver_seq') AS n"))[0].n;
      await q('INSERT INTO Users VALUES ($1,$2,NULL,$3)', [n, b.name.trim().slice(0, 100), hashPassword(b.pw)]);
      await q('INSERT INTO DeliveryDrivers VALUES ($1,$2,TRUE,$3,$4,$5,FALSE)', [n, dn, b.phone.trim().slice(0, 20), b.nid, b.vehicle]);
      return n;
    });
    return send(res, 200, layout(c, { area: 'driver', title: T('Thank you!', 'شكراً!'), body: `<div class="notice good">${T('Your driver account was created. Your User ID is', 'تم إنشاء حساب السائق. رقم المستخدم بتاعك')} <b>${id}</b>. ${T('The admin must approve it before you can log in.', 'لازم المسؤول يوافق عليه قبل ما تقدر تدخل.')}</div><a class="button" href="${L('/driver/login')}">${T('Go to login', 'اذهب للدخول')}</a>` }));
  }

  // portals need their own login
  if (area !== 'CUSTOMER' && !user) return redirect(res, L(AREA_BASE[area] + '/login') + '?next=' + encodeURIComponent(p));

  if (area === 'CUSTOMER') return customerRoutes();
  if (area === 'RESTAURANT') return restaurantRoutes();
  if (area === 'DRIVER') return driverRoutes();
  return adminRoutes();

  // =================== CUSTOMER SITE ===================
  async function customerRoutes() {
    const needLogin = () => redirect(res, L('/login') + '?next=' + encodeURIComponent(p));
    // ----- home: browse stores (use case: Browse Restaurants) -----
    if (sub === '/' && req.method === 'GET') {
      const type = url.searchParams.get('type') || '', q = (url.searchParams.get('q') || '').toLowerCase();
      const all = await db.query('SELECT * FROM Restaurants WHERE approved=TRUE ORDER BY restaurantID');
      const rates = await db.query('SELECT o.restaurantID, AVG(v.rating) AS rating FROM Reviews v JOIN Orders o ON o.orderID=v.orderID GROUP BY o.restaurantID');
      all.forEach((r) => { const x = rates.find((y) => y.restaurantid === r.restaurantid); r.rating = x ? x.rating : null; });
      const types = [...new Map(all.map((r) => [r.type, c.pick(r, 'type', 'typear')])).entries()];
      const list = all.filter((r) => (!type || r.type === type) && (!q || (r.name + r.namear + r.type + r.typear).toLowerCase().includes(q)));
      const chips = `<a class="label${type ? '' : ' accent'}" href="${L('/')}">${T('All', 'الكل')}</a> ` + types.map(([k, v]) => `<a class="label${type === k ? ' accent' : ''}" href="${L('/')}?type=${encodeURIComponent(k)}">${esc(v)}</a>`).join(' ');
      const cards = list.map((r) => `<a class="card link restaurant-card" href="${L('/store/' + r.restaurantid)}">
        <img class="picture" src="/images/${r.image}.jpg" alt="${esc(c.pick(r, 'name', 'namear'))}">
        <h3>${esc(c.pick(r, 'name', 'namear'))}</h3>
        <p class="small-text">${esc(c.pick(r, 'type', 'typear'))} - ${esc(c.pick(r, 'location', 'locationar'))}</p>
        <p><span class="rating">&#9733; ${r.rating ? Number(r.rating).toFixed(1) : T('New', 'جديد')}</span> &nbsp; ${T('Delivery', 'التوصيل')} ${c.egp(r.deliveryfee)}</p></a>`).join('');
      const hero = `<section class="banner" style="background-image: linear-gradient(90deg, rgba(10,87,80,.95) 35%, rgba(15,118,110,.55)), url('/images/burger.jpg');"><div class="container">
        <h1>${T('Order anything in Cairo', 'اطلب أي حاجة في القاهرة')}</h1>
        <p>${T('Your favourite restaurants, delivered to your door.', 'مطاعمك المفضلة، توصيل لحد بيتك.')}</p>
        ${user ? '' : `<a class="button" href="${L('/register')}">${T('Create an account', 'اعمل حساب')}</a>`}</div></section>`;
      return page({ title: T('Stores', 'المتاجر'), hero, active: 'home', body: `
        <h2 style="margin-top:10px">${T('Stores', 'المتاجر')}</h2>
        <p class="small-text">${T('Use case: Browse Restaurants', 'حالة الاستخدام: تصفح المطاعم')}</p>
        <form class="box" method="get" action="${L('/')}" style="margin-top:14px"><div class="row-2">
          <div class="field" style="margin:0"><label for="q">${T('Search', 'بحث')}</label><input type="text" id="q" name="q" value="${esc(url.searchParams.get('q') || '')}" placeholder="${T('Store or type', 'اسم المتجر أو النوع')}"></div>
          <div class="field" style="margin:0"><label>&nbsp;</label><button class="button" type="submit">${T('Search', 'بحث')}</button></div></div></form>
        <p style="margin-top:14px">${chips}</p>
        <div class="grid">${cards || `<p>${T('No stores found.', 'مفيش متاجر مطابقة.')}</p>`}</div>` });
    }
    // ----- one store with its menu (use case: Add Items to Cart) -----
    let m;
    if ((m = /^\/store\/(\d+)$/.exec(sub))) {
      const r = (await db.query('SELECT * FROM Restaurants WHERE restaurantID=$1 AND approved=TRUE', [Number(m[1])]))[0];
      if (!r) return send(res, 404, layout(c, { area: 'customer', title: T('Not found', 'غير موجود'), body: '' }));
      const items = await db.query('SELECT mi.* FROM MenuItems mi JOIN Menus mn ON mn.menuID=mi.menuID WHERE mn.restaurantID=$1 ORDER BY itemID', [r.restaurantid]);
      const added = url.searchParams.get('added');
      const rows = items.map((i) => `<div class="food-item"><div class="food-text"><h3>${esc(c.pick(i, 'name', 'namear'))}</h3>
        ${i.availability ? '' : `<p><span class="label red">${T('Not available', 'غير متاح')}</span></p>`}</div>
        <div><span class="price">${c.egp(i.price)}</span>
        ${i.availability ? `<form method="post" action="${L('/cart/add')}" style="display:inline"><input type="hidden" name="item" value="${i.itemid}"><input type="hidden" name="store" value="${r.restaurantid}"><button class="button small" type="submit">${T('Add to cart', 'أضف للسلة')}</button></form>` : ''}</div></div>`).join('');
      return page({ title: c.pick(r, 'name', 'namear'), sub: `${c.pick(r, 'type', 'typear')} - ${c.pick(r, 'location', 'locationar')} - ${T('Delivery', 'التوصيل')} ${c.egp(r.deliveryfee)}`, active: 'home',
        notice: added ? { text: T('Added to your cart.', 'تمت الإضافة للسلة.') + ` <a href="${L('/cart')}"><u>${T('View cart', 'اعرض السلة')}</u></a>` } : null,
        body: `<p class="small-text">${T('Use case: Add Items to Cart', 'حالة الاستخدام: إضافة أصناف للسلة')}</p><div class="menu-section">${rows}</div>` });
    }
    if (sub === '/cart/add' && req.method === 'POST') {
      const item = (await db.query('SELECT mi.itemID, m.restaurantID FROM MenuItems mi JOIN Menus m ON m.menuID=mi.menuID WHERE mi.itemID=$1 AND mi.availability=TRUE', [Number(body.item)]))[0];
      if (!item) return redirect(res, L('/'));
      if (cart.r !== item.restaurantid) { cart.r = item.restaurantid; cart.items = {}; } // one store per order
      cart.items[item.itemid] = Math.min((cart.items[item.itemid] || 0) + 1, 20);
      return redirect(res, L('/store/' + item.restaurantid) + '?added=1', writeCart(cart, secure));
    }
    if (sub === '/cart/update' && req.method === 'POST') {
      const id = Number(body.item);
      if (body.action === 'remove') delete cart.items[id];
      else if (body.action === 'plus') cart.items[id] = Math.min((cart.items[id] || 0) + 1, 20);
      else if (body.action === 'minus') { cart.items[id] = (cart.items[id] || 1) - 1; if (cart.items[id] < 1) delete cart.items[id]; }
      return redirect(res, L('/cart'), writeCart(cart, secure));
    }
    // ----- cart and checkout (use cases: View Cart, Apply Promo Code, Checkout and Pay) -----
    if (sub === '/cart' || sub === '/checkout') {
      const rows = await cartDetails(cart);
      const store = cart.r ? (await db.query('SELECT * FROM Restaurants WHERE restaurantID=$1', [cart.r]))[0] : null;
      if (!rows.length || !store) return page({ title: T('Your cart', 'السلة'), active: 'cart', body: `<div class="card"><p>${T('Your cart is empty.', 'السلة فاضية.')}</p><a class="button" href="${L('/')}">${T('Browse stores', 'تصفح المتاجر')}</a></div>` });
      const subtotal = rows.reduce((a, r) => a + r.qty * Number(r.price), 0);
      let promo = null, promoMsg = null;
      const code = (body.promo || url.searchParams.get('promo') || '').trim().toUpperCase();
      if (code) {
        promo = (await db.query('SELECT * FROM PromoCodes WHERE code=$1', [code]))[0];
        if (!promo || new Date(promo.expirydate) < new Date()) { promo = null; promoMsg = { bad: true, text: T('This promo code is not valid.', 'كود الخصم ده مش صالح.') }; }
      }
      const discount = promo ? Math.round(subtotal * Number(promo.discount)) / 100 : 0;
      const fee = Number(store.deliveryfee), total = subtotal - discount + fee;
      const summary = `<div class="table-wrap"><table><tr><th>${T('Item', 'الصنف')}</th><th class="right">${T('Qty', 'الكمية')}</th><th class="right">${T('Price', 'السعر')}</th>${sub === '/cart' ? '<th></th>' : ''}</tr>` +
        rows.map((r) => `<tr><td>${esc(c.pick(r, 'name', 'namear'))}</td><td class="right">${r.qty}</td><td class="right">${c.egp(r.qty * Number(r.price))}</td>${sub === '/cart' ? `<td class="right"><form method="post" action="${L('/cart/update')}"><input type="hidden" name="item" value="${r.itemid}">
          <button class="button small grey" name="action" value="minus">-</button> <button class="button small grey" name="action" value="plus">+</button> <button class="button small red" name="action" value="remove">${T('Remove', 'حذف')}</button></form></td>` : ''}</tr>`).join('') +
        `<tr><td colspan="2">${T('Subtotal', 'المجموع الفرعي')}</td><td class="right">${c.egp(subtotal)}</td>${sub === '/cart' ? '<td></td>' : ''}</tr>` +
        (promo ? `<tr><td colspan="2">${T('Promo', 'خصم')} ${esc(promo.code)} (${Number(promo.discount)}%)</td><td class="right">- ${c.egp(discount)}</td>${sub === '/cart' ? '<td></td>' : ''}</tr>` : '') +
        `<tr><td colspan="2">${T('Delivery', 'التوصيل')}</td><td class="right">${c.egp(fee)}</td>${sub === '/cart' ? '<td></td>' : ''}</tr>` +
        `<tr class="total-row"><td colspan="2">${T('Total', 'الإجمالي')}</td><td class="right">${c.egp(total)}</td>${sub === '/cart' ? '<td></td>' : ''}</tr></table></div>`;
      if (sub === '/cart') {
        return page({ title: T('Your cart', 'السلة'), sub: c.pick(store, 'name', 'namear'), active: 'cart', notice: promoMsg, body: `<p class="small-text">${T('Use case: View Cart', 'حالة الاستخدام: عرض السلة')}</p>${summary}
          <p><a class="button grey" href="${L('/store/' + store.restaurantid)}">${T('Add more items', 'أضف أصناف تانية')}</a> <a class="button" href="${L('/checkout')}">${T('Checkout', 'إتمام الطلب')}</a></p>` });
      }
      if (!user) return needLogin();
      const cust = (await db.query('SELECT address, phone FROM Customers WHERE userID=$1', [user.userid]))[0];
      const place = req.method === 'POST' && body.action === 'place';
      if (place) {
        const address = (body.address || '').trim().slice(0, 200), method = body.method === 'CASH' ? 'CASH' : 'CARD';
        // Visa is a demo: only the last 4 digits are kept, the full number is thrown away here
        const digits = String(body.card || '').replace(/\D/g, '');
        if (method === 'CARD' && (digits.length < 13 || digits.length > 19)) return page({ title: T('Checkout', 'إتمام الطلب'), active: 'cart', notice: { bad: true, text: T('Enter a card number for the demo (13 to 19 digits). Do not use a real card.', 'اكتب رقم كارت تجريبي (من 13 لـ 19 رقم). متستخدمش كارت حقيقي.') }, body: `<a class="button" href="${L('/checkout')}">${T('Back', 'رجوع')}</a>` });
        // demo "payment result": a card ending in 0002 is declined, anything else succeeds (flow: Payment Result success / failure)
        if (method === 'CARD' && digits.endsWith('0002')) return page({ title: T('Checkout', 'إتمام الطلب'), active: 'cart', notice: { bad: true, text: T('Payment failed: the card was declined. No order was placed. Try another card or choose cash.', 'فشل الدفع: الكارت اترفض. الطلب ما اتقدمش. جرّب كارت تاني أو اختار كاش.') }, body: `<a class="button" href="${L('/checkout')}">${T('Back to checkout', 'رجوع للدفع')}</a>` });
        const last4 = method === 'CARD' ? digits.slice(-4) : null;
        const bad = rows.find((r) => !r.availability);
        if (!address || bad) return page({ title: T('Checkout', 'إتمام الطلب'), active: 'cart', notice: { bad: true, text: bad ? T('An item in your cart is no longer available.', 'صنف في السلة مبقاش متاح.') : T('Please enter a delivery address.', 'من فضلك اكتب عنوان التوصيل.') }, body: summary });
        const id = await db.transaction(async (q) => {
          const oid = (await q("SELECT nextval('order_seq') AS n"))[0].n;
          await q('INSERT INTO Orders (orderID, customerID, restaurantID, promoCode, orderDate, status, total) VALUES ($1,$2,$3,$4,$5,$6,$7)', [oid, user.userid, store.restaurantid, promo ? promo.code : null, nowCairo(), 'PLACED', total]);
          for (const r of rows) await q('INSERT INTO OrderItems VALUES ($1,$2,$3,$4)', [oid, r.itemid, r.qty, r.price]);
          await q('INSERT INTO Payments VALUES (nextval(\'payment_seq\'),$1,$2,$3,$4,$5)', [oid, total, method, method === 'CASH' ? 'PENDING' : 'PAID', last4]);
          await q('INSERT INTO Deliveries (deliveryID, orderID, driverID, address, deliveryStatus) VALUES (nextval(\'delivery_seq\'),$1,NULL,$2,\'WAITING\')', [oid, address]);
          return oid;
        });
        return redirect(res, L('/order/' + id) + '?new=1', writeCart({ r: 0, items: {} }, secure));
      }
      const mth = (v, en, ar, chk) => `<label class="choice"><input type="radio" name="method" value="${v}"${chk ? ' checked' : ''}> ${T(en, ar)}</label>`;
      return page({ title: T('Checkout', 'إتمام الطلب'), sub: c.pick(store, 'name', 'namear'), active: 'cart', notice: promoMsg, body: `<p class="small-text">${T('Use cases: Apply Promo Code, Checkout and Pay', 'حالات الاستخدام: كود الخصم، الدفع وإتمام الطلب')}</p>
        <div class="two-columns"><div><form class="box" method="post" action="${L('/checkout')}">
          <div class="field"><label for="address">${T('Delivery address', 'عنوان التوصيل')}</label><input type="text" id="address" name="address" required value="${esc(body.address || cust.address)}"></div>
          <div class="field"><label for="promo">${T('Promo code', 'كود الخصم')}</label><input type="text" id="promo" name="promo" value="${esc(code)}" placeholder="WELCOME15"></div>
          <button class="button grey small" name="action" value="apply" type="submit">${T('Apply promo', 'طبّق الكود')}</button>
          <div class="field" style="margin-top:16px"><label>${T('Payment method', 'طريقة الدفع')}</label>${mth('CARD', 'Visa card', 'كارت فيزا', body.method !== 'CASH')}${mth('CASH', 'Cash on delivery', 'كاش عند الاستلام', body.method === 'CASH')}</div>
          <div id="cardbox"${body.method === 'CASH' ? ' style="display:none"' : ''}>
          <div class="notice bad"><b>${T('DEMO ONLY', 'تجربة فقط')}</b> - ${T('no real payment is made. Do not enter a real card. Only the last 4 digits are saved; the full number and CVV are never stored.', 'مفيش دفع حقيقي. متدخلش كارت حقيقي. بيتحفظ آخر 4 أرقام بس، والرقم الكامل والـ CVV مبيتخزنوش.')}</div>
          <div class="field"><label>${T('Visa card number (use 4242 4242 4242 4242)', 'رقم الفيزا (استخدم 4242 4242 4242 4242)')}</label><input type="text" name="card" inputmode="numeric" autocomplete="off" placeholder="4242 4242 4242 4242"></div>
          <div class="row-2"><div class="field"><label>${T('Expiry (MM/YY)', 'الانتهاء (شهر/سنة)')}</label><input type="text" autocomplete="off" placeholder="12/29"></div><div class="field"><label>CVV</label><input type="text" autocomplete="off" placeholder="123" maxlength="4"></div></div>
          </div>
          <script>(function(){var b=document.getElementById('cardbox'),r=document.getElementsByName('method');function f(){var v='CARD';for(var i=0;i<r.length;i++)if(r[i].checked)v=r[i].value;b.style.display=v==='CARD'?'':'none';}for(var i=0;i<r.length;i++)r[i].addEventListener('change',f);f();})();</script>
          <button class="button" name="action" value="place" type="submit">${T('Place order', 'أكّد الطلب')} - ${c.egp(total)}</button></form></div>
          <div class="summary-box"><h2>${T('Order summary', 'ملخص الطلب')}</h2>${summary}</div></div>` });
    }
    // ----- register (use case: Register) -----
    if (sub === '/register') {
      const form = (err, b) => page({ title: T('Create an account', 'عمل حساب'), active: 'register', notice: err ? { bad: true, text: esc(err) } : null, body: `<p class="small-text">${T('Use case: Register', 'حالة الاستخدام: تسجيل')}</p>
        <form class="box" method="post" action="${L('/register')}" style="max-width:480px">
          <div class="field"><label>${T('Full name', 'الاسم بالكامل')}</label><input type="text" name="name" required value="${esc(b.name)}"></div>
          <div class="field"><label>${T('Phone', 'التليفون')}</label><input type="tel" name="phone" required value="${esc(b.phone)}"></div>
          <div class="field"><label>${T('Address', 'العنوان')}</label><input type="text" name="address" required value="${esc(b.address)}"></div>
          <div class="field"><label>${T('Password (at least 6 characters)', 'كلمة المرور (6 حروف على الأقل)')}</label><input type="password" name="pw" required minlength="6"></div>
          <button class="button" type="submit">${T('Register', 'سجّل')}</button></form>` });
      if (req.method !== 'POST') return form(null, {});
      const b = body;
      if (!b.name || !b.phone || !b.address || (b.pw || '').length < 6) return form(T('Please fill every field (password at least 6 characters).', 'من فضلك املا كل الخانات (كلمة المرور 6 حروف على الأقل).'), b);
      const id = await db.transaction(async (q) => {
        const n = (await q("SELECT nextval('user_seq') AS n"))[0].n;
        await q('INSERT INTO Users VALUES ($1,$2,NULL,$3)', [n, b.name.trim().slice(0, 100), hashPassword(b.pw)]);
        await q('INSERT INTO Customers VALUES ($1,$2,$3)', [n, b.address.trim().slice(0, 200), b.phone.trim().slice(0, 20)]);
        return n;
      });
      return redirect(res, L('/account') + '?id=' + id, cookieStr(COOKIE.CUSTOMER, makeSession(id), secure, 8 * 3600));
    }
    if (sub === '/account') return page({ title: T('Welcome!', 'أهلاً بيك!'), body: `<div class="notice good">${T('Your account is ready. Your User ID is', 'حسابك جاهز. رقم المستخدم بتاعك')} <b>${esc(url.searchParams.get('id'))}</b>. ${T('Use it with your password to log in next time.', 'استخدمه مع كلمة المرور لما تدخل المرة الجاية.')}</div><a class="button" href="${L('/')}">${T('Start ordering', 'ابدأ اطلب')}</a>` });

    // ----- my orders / tracking / cancel / rate (login needed) -----
    if (sub === '/orders' || sub === '/track') {
      if (!user) return needLogin();
      const rows = await db.query('SELECT o.orderID, o.status, o.total, o.orderDate, r.name, r.nameAr FROM Orders o JOIN Restaurants r ON r.restaurantID=o.restaurantID WHERE o.customerID=$1 ORDER BY o.orderID DESC', [user.userid]);
      return page({ title: T('My Orders', 'طلباتي'), active: 'orders', body: `<p class="small-text">${T('Use case: My Orders', 'حالة الاستخدام: طلباتي')}</p>` + (rows.length ? `<div class="table-wrap"><table><tr><th>#</th><th>${T('Store', 'المتجر')}</th><th>${T('Date', 'التاريخ')}</th><th>${T('Status', 'الحالة')}</th><th class="right">${T('Total', 'الإجمالي')}</th><th></th></tr>` +
        rows.map((o) => `<tr><td>${o.orderid}</td><td>${esc(c.pick(o, 'name', 'namear'))}</td><td>${c.day(o.orderdate)} ${c.time(o.orderdate)}</td><td><span class="label ${o.status === 'DELIVERED' ? 'green' : o.status === 'CANCELLED' ? 'red' : 'accent'}">${c.status(o.status)}</span></td><td class="right">${c.egp(o.total)}</td><td class="right"><a class="button small" href="${L('/order/' + o.orderid)}">${T('Track', 'تتبع')}</a></td></tr>`).join('') + '</table></div>'
        : `<div class="card"><p>${T('No orders yet.', 'مفيش طلبات لسه.')}</p><a class="button" href="${L('/')}">${T('Browse stores', 'تصفح المتاجر')}</a></div>`) });
    }
    if ((m = /^\/order\/(\d+)(\/cancel|\/rate)?$/.exec(sub))) {
      if (!user) return needLogin();
      const id = Number(m[1]);
      const o = (await db.query('SELECT o.*, r.name, r.nameAr FROM Orders o JOIN Restaurants r ON r.restaurantID=o.restaurantID WHERE o.orderID=$1 AND o.customerID=$2', [id, user.userid]))[0];
      if (!o) return send(res, 404, layout(c, { area: 'customer', title: T('Order not found', 'الطلب مش موجود'), body: `<a class="button" href="${L('/orders')}">${T('My Orders', 'طلباتي')}</a>`, user }));
      const d = (await db.query('SELECT d.*, u.name AS drivername FROM Deliveries d LEFT JOIN Users u ON u.userID=d.driverID WHERE d.orderID=$1', [id]))[0];
      const pay = (await db.query('SELECT * FROM Payments WHERE orderID=$1', [id]))[0];
      const rev = (await db.query('SELECT * FROM Reviews WHERE orderID=$1', [id]))[0];
      if (m[2] === '/cancel') { // use case: Cancel Order (only while just placed)
        if (o.status !== 'PLACED') return page({ title: T('Cancel order', 'إلغاء الطلب'), active: 'orders', notice: { bad: true, text: T('This order can no longer be cancelled because the restaurant already accepted it.', 'مينفعش تلغي الطلب لأن المطعم قبله بالفعل.') }, body: `<a class="button" href="${L('/order/' + id)}">${T('Back to tracking', 'رجوع للتتبع')}</a>` });
        if (req.method === 'POST') {
          await db.transaction(async (q) => {
            await q("UPDATE Orders SET status='CANCELLED' WHERE orderID=$1 AND status='PLACED'", [id]);
            await q("UPDATE Payments SET status='REFUNDED' WHERE orderID=$1 AND status='PAID'", [id]);
          });
          return redirect(res, L('/order/' + id) + '?cancelled=1');
        }
        return page({ title: T('Cancel order', 'إلغاء الطلب') + ' #' + id, active: 'orders', body: `<p class="small-text">${T('Use case: Cancel Order', 'حالة الاستخدام: إلغاء الطلب')}</p><div class="card"><p>${T('You can cancel only while the order is just placed. Paid orders are refunded.', 'تقدر تلغي بس وقت ما الطلب يكون لسه متقدم. الطلبات المدفوعة بتتسترد.')}</p>
          <form method="post" action="${L('/order/' + id + '/cancel')}"><button class="button red" type="submit">${T('Yes, cancel my order', 'أيوه، إلغي الطلب')}</button> <a class="button grey" href="${L('/order/' + id)}">${T('No, keep it', 'لأ، سيبه')}</a></form></div>` });
      }
      if (m[2] === '/rate') { // use case: Rate Order (once, after delivery)
        if (o.status !== 'DELIVERED' || rev) return redirect(res, L('/order/' + id));
        if (req.method === 'POST') {
          const rating = Math.min(5, Math.max(1, Number(body.rating) || 5));
          await db.query("INSERT INTO Reviews VALUES (nextval('review_seq'),$1,$2,$3,$4)", [id, user.userid, rating, (body.comment || '').slice(0, 300)]);
          return redirect(res, L('/order/' + id) + '?rated=1');
        }
        return page({ title: T('Rate order', 'قيّم الطلب') + ' #' + id, active: 'orders', body: `<p class="small-text">${T('Use case: Rate Order', 'حالة الاستخدام: تقييم الطلب')}</p><form class="box" method="post" action="${L('/order/' + id + '/rate')}" style="max-width:480px">
          <div class="field"><label>${T('Rating', 'التقييم')}</label>${[5, 4, 3, 2, 1].map((n) => `<label class="choice"><input type="radio" name="rating" value="${n}"${n === 5 ? ' checked' : ''}> ${'&#9733;'.repeat(n)}</label>`).join('')}</div>
          <div class="field"><label>${T('Comment (optional)', 'تعليق (اختياري)')}</label><textarea name="comment" rows="3"></textarea></div>
          <button class="button" type="submit">${T('Send review', 'ابعت التقييم')}</button></form>` });
      }
      // tracking page (use case: Track Order)
      const stages = ['PLACED', 'CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'], at = stages.indexOf(o.status);
      const strip = o.status === 'CANCELLED' ? '' : `<div class="progress">${stages.map((s, i) => `<div class="${i < at || o.status === 'DELIVERED' ? 'done' : i === at ? 'now' : ''}">${c.status(s)}</div>`).join('')}</div>`;
      const ups = [[o.orderdate, T('Order placed', 'تم تقديم الطلب')], [o.acceptedat, T('The restaurant accepted your order', 'المطعم قبل طلبك')], [o.preparingat, T('The restaurant started preparing your order', 'المطعم بدأ يحضّر طلبك')],
        [o.readyat, T('Your order is ready for pickup', 'طلبك جاهز للاستلام')], [d && d.acceptedat, d && d.drivername ? T('Driver ', 'السائق ') + esc(d.drivername) + T(' accepted your delivery', ' قبل توصيل طلبك') : ''],
        [d && d.pickedupat, T('The driver picked up your order', 'السائق استلم طلبك')], [d && d.deliveredat, T('Your order was delivered', 'تم توصيل طلبك')]].filter((x) => x[0]).reverse();
      const msg = { PLACED: T('Waiting for the restaurant to accept your order.', 'في انتظار قبول المطعم لطلبك.'), CONFIRMED: T('The restaurant accepted your order.', 'المطعم قبل طلبك.'), PREPARING: T('The restaurant is preparing your order.', 'المطعم بيحضّر طلبك.'), OUT_FOR_DELIVERY: T('Your driver is on the way.', 'السائق في الطريق ليك.'), DELIVERED: T('Your order was delivered. Enjoy!', 'تم توصيل طلبك. بالهنا!'), CANCELLED: T('This order was cancelled.', 'الطلب ده اتلغى.') }[o.status];
      const items = await db.query('SELECT oi.quantity, oi.unitPrice, mi.name, mi.nameAr FROM OrderItems oi JOIN MenuItems mi ON mi.itemID=oi.itemID WHERE oi.orderID=$1', [id]);
      return page({ title: T('Order', 'الطلب') + ' #' + id, sub: c.pick(o, 'name', 'namear') + ' - ' + T('Total', 'الإجمالي') + ' ' + c.egp(o.total), active: 'orders',
        notice: url.searchParams.get('new') ? { text: T('Payment successful. Your order was placed. Thank you!', 'تم الدفع بنجاح. تم تقديم طلبك. شكراً!') } : url.searchParams.get('cancelled') ? { text: T('Refund confirmation: your order was cancelled and the payment status is now Refunded (if you paid by Visa). Amount: ', 'تأكيد الاسترداد: تم إلغاء طلبك وحالة الدفع بقت مُسترد (لو دفعت بالفيزا). المبلغ: ') + c.egp(o.total) } : url.searchParams.get('rated') ? { text: T('Thanks for your review.', 'شكراً على تقييمك.') } : null,
        body: `<p class="small-text">${T('Use case: Track Order', 'حالة الاستخدام: تتبع الطلب')}</p><div class="card">${strip}<p><b>${msg}</b></p>
          ${o.status !== 'CANCELLED' ? `<p>${T('Driver status', 'حالة السائق')}: <b>${({ ACCEPTED: T('Driver accepted, heading to the restaurant', 'السائق قبل الطلب وفي طريقه للمطعم'), ON_THE_WAY: T('Driver is on the way to you', 'السائق في الطريق ليك'), DELIVERED: T('Delivered', 'تم التوصيل') })[d && d.deliverystatus] || T('Waiting for a driver', 'في انتظار سائق')}</b></p>` : ''}
          ${d && d.currentlocation && ['ACCEPTED', 'ON_THE_WAY'].includes(d.deliverystatus) && o.status !== 'CANCELLED' ? `<p>${T('Driver location', 'مكان السائق')}: <b>${(() => { const x = LOCATIONS.find((l) => l[0] === d.currentlocation); return x ? T(x[1], x[2]) : ''; })()}</b></p>` : ''}
          ${d && d.drivername && o.status !== 'CANCELLED' ? `<p>${T('Driver', 'السائق')}: <b>${esc(d.drivername)}</b></p>` : ''}
          <p class="small-text">${T('Delivery address', 'عنوان التوصيل')}: ${esc(d ? d.address : '')} &nbsp; | &nbsp; ${T('Payment', 'الدفع')}: ${pay.method === 'CARD' ? T('Visa ending ', 'فيزا تنتهي بـ ') + esc(pay.cardlast4) : T('Cash on delivery', 'كاش عند الاستلام')} - ${c.status(pay.status)}</p>
          ${o.status === 'PLACED' ? `<a class="button red small" href="${L('/order/' + id + '/cancel')}">${T('Cancel order', 'إلغاء الطلب')}</a>` : ''}
          ${o.status === 'DELIVERED' && !rev ? `<a class="button" href="${L('/order/' + id + '/rate')}">${T('Rate order', 'قيّم الطلب')}</a>` : ''}
          ${rev ? `<p>${T('Your rating', 'تقييمك')}: <span class="rating">${'&#9733;'.repeat(rev.rating)}</span> ${esc(rev.comment)}</p>` : ''}</div>
          <div class="card" style="margin-top:20px"><h2>${T('Order updates', 'تحديثات الطلب')}</h2><ul class="updates">${ups.map((x) => `<li>${x[1]}<span>${c.time(x[0])}</span></li>`).join('')}</ul></div>
          <div class="card" style="margin-top:20px"><h2>${T('Items', 'الأصناف')}</h2><ul>${items.map((i) => `<li>${i.quantity} x ${esc(c.pick(i, 'name', 'namear'))} - ${c.egp(i.quantity * Number(i.unitprice))}</li>`).join('')}</ul></div>` });
    }
    return send(res, 404, layout(c, { area: 'customer', title: T('Page not found', 'الصفحة مش موجودة'), body: `<a class="button" href="${L('/')}">${T('Home', 'الرئيسية')}</a>` }));
  }

  // =================== RESTAURANT PORTAL ===================
  async function restaurantRoutes() {
    const r = (await db.query('SELECT * FROM Restaurants WHERE ownerID=$1', [user.userid]))[0];
    let m;
    if ((m = /^\/order\/(\d+)\/(accept|reject|prepare|ready)$/.exec(sub)) && req.method === 'POST') {
      const id = Number(m[1]), now = nowCairo(), act = m[2];
      await db.transaction(async (q) => {
        if (act === 'accept') await q("UPDATE Orders SET status='CONFIRMED', acceptedAt=$3 WHERE orderID=$1 AND restaurantID=$2 AND status='PLACED'", [id, r.restaurantid, now]);
        if (act === 'prepare') await q("UPDATE Orders SET status='PREPARING', preparingAt=$3 WHERE orderID=$1 AND restaurantID=$2 AND status='CONFIRMED'", [id, r.restaurantid, now]);
        if (act === 'reject') {
          const done = await q("UPDATE Orders SET status='CANCELLED' WHERE orderID=$1 AND restaurantID=$2 AND status='PLACED' RETURNING orderID", [id, r.restaurantid]);
          if (done.length) await q("UPDATE Payments SET status='REFUNDED' WHERE orderID=$1 AND status='PAID'", [id]);
        }
        if (act === 'ready') {
          const ok = await q("UPDATE Orders SET readyAt=$3 WHERE orderID=$1 AND restaurantID=$2 AND status='PREPARING' AND readyAt IS NULL RETURNING orderID", [id, r.restaurantid, now]);
          if (ok.length) await q("UPDATE Deliveries SET deliveryStatus='READY' WHERE orderID=$1", [id]);
        }
      });
      return redirect(res, L('/restaurant'));
    }
    if (sub === '/menu/toggle' && req.method === 'POST') {
      await db.query('UPDATE MenuItems SET availability = NOT availability WHERE itemID=$1 AND menuID IN (SELECT menuID FROM Menus WHERE restaurantID=$2)', [Number(body.item), r.restaurantid]);
      return redirect(res, L('/restaurant/menu'));
    }
    if (sub === '/menu/price' && req.method === 'POST') {
      const price = Number(body.price);
      if (price > 0 && price < 100000) await db.query('UPDATE MenuItems SET price=$3 WHERE itemID=$1 AND menuID IN (SELECT menuID FROM Menus WHERE restaurantID=$2)', [Number(body.item), r.restaurantid, price]);
      await db.query('UPDATE Menus SET lastUpdated=$2 WHERE restaurantID=$1', [r.restaurantid, nowCairo()]);
      return redirect(res, L('/restaurant/menu'));
    }
    if (sub === '/menu/add' && req.method === 'POST') {
      const price = Number(body.price), name = (body.name || '').trim().slice(0, 100);
      const menu = (await db.query('SELECT MIN(menuID) AS id FROM Menus WHERE restaurantID=$1', [r.restaurantid]))[0];
      if (name && price > 0 && price < 100000) await db.query("INSERT INTO MenuItems VALUES (nextval('item_seq'),$1,$2,$3,$4,TRUE)", [menu.id, name, (body.nameAr || name).trim().slice(0, 100), price]);
      return redirect(res, L('/restaurant/menu'));
    }
    if (sub === '/menu') {
      const items = await db.query('SELECT mi.* FROM MenuItems mi JOIN Menus mn ON mn.menuID=mi.menuID WHERE mn.restaurantID=$1 ORDER BY mi.itemID', [r.restaurantid]);
      return page({ title: T('Menu', 'المنيو') + ' - ' + c.pick(r, 'name', 'namear'), active: 'menu', body: `<p class="small-text">${T('Use case: Manage Menu', 'حالة الاستخدام: إدارة المنيو')}</p><div class="table-wrap"><table><tr><th>${T('Item', 'الصنف')}</th><th>${T('Price', 'السعر')}</th><th>${T('Available', 'متاح')}</th></tr>` +
        items.map((i) => `<tr><td>${esc(c.pick(i, 'name', 'namear'))}</td><td><form method="post" action="${L('/restaurant/menu/price')}"><input type="hidden" name="item" value="${i.itemid}"><input type="number" step="1" min="1" name="price" value="${Number(i.price)}" style="width:90px"> <button class="button small grey">${T('Save', 'حفظ')}</button></form></td>
          <td><form method="post" action="${L('/restaurant/menu/toggle')}"><input type="hidden" name="item" value="${i.itemid}"><button class="button small ${i.availability ? 'green' : 'red'}">${i.availability ? T('Yes (tap to hide)', 'متاح (اضغط للإخفاء)') : T('No (tap to show)', 'غير متاح (اضغط للإظهار)')}</button></form></td></tr>`).join('') + `</table></div>
        <form class="box" method="post" action="${L('/restaurant/menu/add')}" style="max-width:520px"><h3>${T('Add an item', 'إضافة صنف')}</h3>
          <div class="field"><label>${T('Name (English)', 'الاسم (إنجليزي)')}</label><input type="text" name="name" required></div>
          <div class="field"><label>${T('Name (Arabic)', 'الاسم (عربي)')}</label><input type="text" name="nameAr"></div>
          <div class="field"><label>${T('Price (EGP)', 'السعر (جنيه)')}</label><input type="number" name="price" min="1" required></div><button class="button">${T('Add', 'إضافة')}</button></form>` });
    }
    if (sub === '/') {
      const orders = await db.query(`SELECT o.orderID, o.status, o.total, o.orderDate, u.name AS customer, d.deliveryStatus, d.address, dr.name AS drivername
        FROM Orders o JOIN Users u ON u.userID=o.customerID JOIN Deliveries d ON d.orderID=o.orderID LEFT JOIN Users dr ON dr.userID=d.driverID
        WHERE o.restaurantID=$1 ORDER BY o.orderID DESC`, [r.restaurantid]);
      const itemsOf = async (id) => (await db.query('SELECT oi.quantity, mi.name, mi.nameAr FROM OrderItems oi JOIN MenuItems mi ON mi.itemID=oi.itemID WHERE oi.orderID=$1', [id])).map((i) => `${i.quantity} x ${esc(c.pick(i, 'name', 'namear'))}`).join(', ');
      const btn = (id, act, cls, label) => `<form method="post" action="${L('/restaurant/order/' + id + '/' + act)}" style="display:inline"><button class="button small ${cls}" type="submit">${label}</button></form> `;
      const groups = [
        [T('New orders', 'طلبات جديدة'), (o) => o.status === 'PLACED', (o) => btn(o.orderid, 'accept', 'green', T('Accept', 'قبول')) + btn(o.orderid, 'reject', 'red', T('Reject', 'رفض'))],
        [T('Accepted', 'تم القبول'), (o) => o.status === 'CONFIRMED', (o) => btn(o.orderid, 'prepare', '', T('Start preparing', 'ابدأ التحضير'))],
        [T('Preparing', 'قيد التحضير'), (o) => o.status === 'PREPARING' && o.deliverystatus === 'WAITING', (o) => btn(o.orderid, 'ready', 'green', T('Mark as ready', 'جاهز للاستلام'))],
        [T('Waiting for the driver', 'في انتظار السائق'), (o) => o.status === 'PREPARING' && o.deliverystatus !== 'WAITING', (o) => c.status(o.deliverystatus) + (o.drivername ? ' - ' + esc(o.drivername) : '')],
        [T('With the driver / finished', 'مع السائق / منتهية'), (o) => ['OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'].includes(o.status), (o) => c.status(o.status) + (o.drivername ? ' - ' + esc(o.drivername) : '')]
      ];
      let html = '';
      for (const [title, test, action] of groups) {
        const list = orders.filter(test);
        html += `<h2 style="margin-top:24px">${title} (${list.length})</h2>`;
        if (!list.length) { html += `<p class="small-text">-</p>`; continue; }
        html += `<div class="table-wrap"><table><tr><th>#</th><th>${T('Customer', 'العميل')}</th><th>${T('Items', 'الأصناف')}</th><th>${T('Time', 'الوقت')}</th><th class="right">${T('Total', 'الإجمالي')}</th><th></th></tr>`;
        for (const o of list) html += `<tr><td>${o.orderid}</td><td>${esc(o.customer)}</td><td>${await itemsOf(o.orderid)}</td><td>${c.time(o.orderdate)}</td><td class="right">${c.egp(o.total)}</td><td class="right">${action(o)}</td></tr>`;
        html += '</table></div>';
      }
      return page({ title: c.pick(r, 'name', 'namear') + ' - ' + T('Orders', 'الطلبات'), sub: T('Use cases: Accept Order, Prepare Order', 'حالات الاستخدام: قبول الطلب، تحضير الطلب'), active: 'orders', body: html });
    }
    return send(res, 404, layout(c, { area: 'restaurant', title: T('Page not found', 'الصفحة مش موجودة'), body: '' }));
  }

  // =================== DRIVER PORTAL ===================
  async function driverRoutes() {
    let m;
    if ((m = /^\/delivery\/(\d+)\/location$/.exec(sub)) && req.method === 'POST') { // use case: Driver Location
      const loc = LOCATIONS.find((x) => x[0] === body.location);
      if (loc) await db.query("UPDATE Deliveries SET currentLocation=$3 WHERE orderID=$1 AND driverID=$2 AND deliveryStatus IN ('ACCEPTED','ON_THE_WAY')", [Number(m[1]), user.userid, loc[0]]);
      return redirect(res, L('/driver'));
    }
    if ((m = /^\/delivery\/(\d+)\/(accept|pickup|deliver)$/.exec(sub)) && req.method === 'POST') {
      const id = Number(m[1]), now = nowCairo(), act = m[2];
      await db.transaction(async (q) => {
        if (act === 'accept') {
          const ok = await q("UPDATE Deliveries SET driverID=$2, deliveryStatus='ACCEPTED', acceptedAt=$3 WHERE orderID=$1 AND deliveryStatus='READY' AND driverID IS NULL RETURNING orderID", [id, user.userid, now]);
          if (ok.length) await q('UPDATE DeliveryDrivers SET availability=FALSE WHERE userID=$1', [user.userid]);
        }
        if (act === 'pickup') {
          const ok = await q("UPDATE Deliveries SET deliveryStatus='ON_THE_WAY', pickedUpAt=$3 WHERE orderID=$1 AND driverID=$2 AND deliveryStatus='ACCEPTED' RETURNING orderID", [id, user.userid, now]);
          if (ok.length) await q("UPDATE Orders SET status='OUT_FOR_DELIVERY' WHERE orderID=$1", [id]);
        }
        if (act === 'deliver') {
          const ok = await q("UPDATE Deliveries SET deliveryStatus='DELIVERED', deliveredAt=$3 WHERE orderID=$1 AND driverID=$2 AND deliveryStatus='ON_THE_WAY' RETURNING orderID", [id, user.userid, now]);
          if (ok.length) {
            await q("UPDATE Orders SET status='DELIVERED' WHERE orderID=$1", [id]);
            await q("UPDATE Payments SET status='PAID' WHERE orderID=$1 AND status='PENDING'", [id]);
            await q('UPDATE DeliveryDrivers SET availability=TRUE WHERE userID=$1', [user.userid]);
          }
        }
      });
      return redirect(res, L('/driver'));
    }
    if (sub === '/') {
      const sel = `SELECT d.orderID, d.deliveryStatus, d.currentLocation, d.address, d.driverID, o.total, o.orderDate, r.name, r.nameAr, r.location, r.locationAr, u.name AS customer, c.phone, p.method, p.status AS paystatus
        FROM Deliveries d JOIN Orders o ON o.orderID=d.orderID JOIN Restaurants r ON r.restaurantID=o.restaurantID JOIN Users u ON u.userID=o.customerID JOIN Customers c ON c.userID=o.customerID JOIN Payments p ON p.orderID=o.orderID `;
      const open = await db.query(sel + "WHERE d.deliveryStatus='READY' AND d.driverID IS NULL ORDER BY d.orderID", []);
      const mine = await db.query(sel + "WHERE d.driverID=$1 AND d.deliveryStatus IN ('ACCEPTED','ON_THE_WAY') ORDER BY d.orderID", [user.userid]);
      const done = await db.query(sel + "WHERE d.driverID=$1 AND d.deliveryStatus='DELIVERED' ORDER BY d.orderID DESC", [user.userid]);
      const me = (await db.query('SELECT d.driverID, d.phone, d.vehicleType, d.availability FROM DeliveryDrivers d WHERE d.userID=$1', [user.userid]))[0];
      const profile = `<div class="card" style="margin-bottom:20px"><h3>${T('My profile', 'بياناتي')}</h3><p>${esc(user.name)} - ID ${user.userid} - ${T('Phone', 'التليفون')}: ${esc(me.phone)} - ${T('Vehicle', 'المركبة')}: <b>${c.vehicle(me.vehicletype)}</b> - ${me.availability ? `<span class="label green">${T('Available', 'متاح')}</span>` : `<span class="label red">${T('Busy', 'مشغول')}</span>`}</p></div>`;
      const locForm = (o) => `<form method="post" action="${L('/driver/delivery/' + o.orderid + '/location')}" style="display:block;margin-bottom:6px"><select name="location">${LOCATIONS.map((x) => `<option value="${x[0]}"${o.currentlocation === x[0] ? ' selected' : ''}>${T(x[1], x[2])}</option>`).join('')}</select> <button class="button small grey" type="submit">${T('Update my location', 'حدّث مكاني')}</button></form>`;
      const btn = (id, act, cls, label) => `<form method="post" action="${L('/driver/delivery/' + id + '/' + act)}" style="display:inline"><button class="button small ${cls}" type="submit">${label}</button></form>`;
      const table = (rows, action, withCustomer) => rows.length ? `<div class="table-wrap"><table><tr><th>#</th><th>${T('Pickup (store)', 'الاستلام (المتجر)')}</th><th>${T('Deliver to', 'التوصيل إلى')}</th><th>${T('Collect', 'التحصيل')}</th><th></th></tr>` +
        rows.map((o) => `<tr><td>${o.orderid}</td><td>${esc(c.pick(o, 'name', 'namear'))}<br><span class="small-text">${esc(c.pick(o, 'location', 'locationar'))}</span></td><td>${esc(o.address)}${withCustomer ? `<br><span class="small-text">${esc(o.customer)} - ${esc(o.phone)}</span>` : ''}</td>
          <td>${o.method === 'CASH' && o.paystatus !== 'PAID' ? c.egp(o.total) + ' ' + T('cash', 'كاش') : T('Paid online', 'مدفوع أونلاين')}</td><td class="right">${action(o)}</td></tr>`).join('') + '</table></div>' : '<p class="small-text">-</p>';
      return page({ title: T('Deliveries', 'التوصيلات'), sub: T('Use cases: Receive Delivery Request, Pick Up Order, Confirm Delivery', 'حالات الاستخدام: استلام طلب توصيل، استلام الأوردر، تأكيد التوصيل'), active: 'deliveries', body: `${profile}
        <h2>${T('New requests', 'طلبات جديدة')} (${open.length})</h2>${table(open, (o) => btn(o.orderid, 'accept', 'green', T('Accept', 'قبول')), false)}
        <h2 style="margin-top:24px">${T('My current deliveries', 'توصيلاتي الحالية')} (${mine.length})</h2>${table(mine, (o) => locForm(o) + (o.deliverystatus === 'ACCEPTED' ? btn(o.orderid, 'pickup', '', T('Pick up order', 'استلمت الأوردر')) : btn(o.orderid, 'deliver', 'green', T('Confirm delivery', 'تأكيد التوصيل'))), true)}
        <h2 style="margin-top:24px">${T('Delivered', 'تم التوصيل')} (${done.length})</h2>${table(done, () => `<span class="label green">${c.status('DELIVERED')}</span>`, false)}` });
    }
    return send(res, 404, layout(c, { area: 'driver', title: T('Page not found', 'الصفحة مش موجودة'), body: '' }));
  }

  // =================== ADMIN PORTAL ===================
  async function adminRoutes() {
    let am;
    if ((am = /^\/driver\/(\d+)\/approve$/.exec(sub)) && req.method === 'POST') {
      await db.query('UPDATE DeliveryDrivers SET approved=TRUE WHERE userID=$1', [Number(am[1])]);
      return redirect(res, L('/admin'));
    }
    if ((am = /^\/restaurant\/(\d+)\/approve$/.exec(sub)) && req.method === 'POST') {
      await db.query('UPDATE Restaurants SET approved=TRUE WHERE restaurantID=$1', [Number(am[1])]);
      return redirect(res, L('/admin'));
    }
    if (sub === '/reports') {
      const per = await db.query("SELECT r.name, r.nameAr, COUNT(o.orderID) AS orders, COALESCE(SUM(o.total),0) AS revenue FROM Restaurants r LEFT JOIN Orders o ON o.restaurantID=r.restaurantID AND o.status<>'CANCELLED' GROUP BY r.restaurantID, r.name, r.nameAr ORDER BY r.restaurantID");
      const st = await db.query('SELECT status, COUNT(*) AS n FROM Orders GROUP BY status ORDER BY status');
      const tot = per.reduce((a, r) => a + Number(r.revenue), 0), cnt = per.reduce((a, r) => a + Number(r.orders), 0);
      const max = Math.max(1, ...per.map((r) => Number(r.revenue)));
      return page({ title: T('Reports', 'التقارير'), sub: T('Use case: View Reports', 'حالة الاستخدام: عرض التقارير'), active: 'reports', body: `
        <div class="grid"><div class="card"><p class="small-text">${T('Orders (not cancelled)', 'الطلبات (غير الملغية)')}</p><div class="big-number">${cnt}</div></div><div class="card"><p class="small-text">${T('Revenue', 'الإيرادات')}</p><div class="big-number">${c.egp(tot)}</div></div></div>
        <h2 style="margin-top:24px">${T('Orders and revenue per store', 'الطلبات والإيرادات لكل متجر')}</h2>
        ${per.map((r) => `<div class="bar-row"><span class="name">${esc(c.pick(r, 'name', 'namear'))}</span><span class="bar"><div style="width:${Math.round((Number(r.revenue) / max) * 100)}%"></div></span><span class="number">${r.orders} - ${c.egp(r.revenue)}</span></div>`).join('')}
        <h2 style="margin-top:24px">${T('Orders by status', 'الطلبات حسب الحالة')}</h2><ul>${st.map((s) => `<li>${c.status(s.status)}: ${s.n}</li>`).join('')}</ul>` });
    }
    if (sub === '/') {
      const users = await db.query(`SELECT u.userID, u.name, u.email, CASE WHEN a.userID IS NOT NULL THEN 'ADMIN' WHEN d.userID IS NOT NULL THEN 'DRIVER' WHEN r.ownerID IS NOT NULL THEN 'RESTAURANT' ELSE 'CUSTOMER' END AS role
        FROM Users u LEFT JOIN Admins a ON a.userID=u.userID LEFT JOIN DeliveryDrivers d ON d.userID=u.userID LEFT JOIN Restaurants r ON r.ownerID=u.userID ORDER BY u.userID`);
      const rests = await db.query('SELECT r.*, u.name AS owner FROM Restaurants r LEFT JOIN Users u ON u.userID=r.ownerID ORDER BY restaurantID');
      const roleName = { ADMIN: T('Admin', 'مسؤول'), DRIVER: T('Driver', 'سائق'), RESTAURANT: T('Restaurant', 'مطعم'), CUSTOMER: T('Customer', 'عميل') };
      const drivers = await db.query('SELECT u.userID, u.name, d.driverID, d.phone, d.nationalID, d.vehicleType, d.approved FROM DeliveryDrivers d JOIN Users u ON u.userID=d.userID ORDER BY u.userID');
      const drvHtml = `<h2 style="margin-top:24px">${T('Delivery drivers', 'سائقو التوصيل')} (${drivers.length})</h2><div class="table-wrap"><table><tr><th>ID</th><th>${T('Name', 'الاسم')}</th><th>${T('Phone', 'التليفون')}</th><th>${T('National ID', 'الرقم القومي')}</th><th>${T('Vehicle', 'المركبة')}</th><th>${T('Status', 'الحالة')}</th></tr>` +
        drivers.map((d) => `<tr><td>${d.userid}</td><td>${esc(d.name)}</td><td>${esc(d.phone)}</td><td>${esc(d.nationalid)}</td><td>${c.vehicle(d.vehicletype)}</td><td>${d.approved ? `<span class="label green">${T('Approved', 'موافَق عليه')}</span>` : `<form method="post" action="${L('/admin/driver/' + d.userid + '/approve')}"><button class="button small green">${T('Approve', 'موافقة')}</button></form>`}</td></tr>`).join('') + '</table></div>';
      return page({ title: T('Manage users and restaurants', 'إدارة المستخدمين والمطاعم'), sub: T('Use case: Manage Users & Restaurants', 'حالة الاستخدام: إدارة المستخدمين والمطاعم'), active: 'users', body: `
        <h2>${T('Users', 'المستخدمون')} (${users.length})</h2><div class="table-wrap"><table><tr><th>ID</th><th>${T('Name', 'الاسم')}</th><th>${T('Email', 'البريد')}</th><th>${T('Role', 'الدور')}</th></tr>${users.map((u) => `<tr><td>${u.userid}</td><td>${esc(u.name)}</td><td>${esc(u.email || '-')}</td><td>${roleName[u.role]}</td></tr>`).join('')}</table></div>
        <h2 style="margin-top:24px">${T('Stores', 'المتاجر')} (${rests.length})</h2><div class="table-wrap"><table><tr><th>ID</th><th>${T('Name', 'الاسم')}</th><th>${T('Type', 'النوع')}</th><th>${T('Location', 'المكان')}</th><th>${T('Owner (user)', 'المسؤول (مستخدم)')}</th><th></th></tr>${rests.map((r) => `<tr><td>${r.restaurantid}</td><td>${esc(c.pick(r, 'name', 'namear'))}</td><td>${esc(c.pick(r, 'type', 'typear'))}</td><td>${esc(c.pick(r, 'location', 'locationar'))}</td><td>${esc(r.owner)}</td><td>${r.approved ? `<span class="label green">${T('Approved', 'موافَق عليه')}</span>` : `<form method="post" action="${L('/admin/restaurant/' + r.restaurantid + '/approve')}"><button class="button small green">${T('Approve', 'موافقة')}</button></form>`}</td></tr>`).join('')}</table></div>${drvHtml}` });
    }
    return send(res, 404, layout(c, { area: 'admin', title: T('Page not found', 'الصفحة مش موجودة'), body: '' }));
  }
}

(async () => {
  await db.createTables();
  await seed();
  http.createServer((req, res) => handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) send(res, 500, '<p>Something went wrong. Please try again.</p>'); })).listen(PORT, () => console.log('Talabat running on port ' + PORT));
})();
