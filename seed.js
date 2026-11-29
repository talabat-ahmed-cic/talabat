// Sample data (same story as the website): order 1042, Ahmed Magdy, Pizza Hut, driver Karim Fouad.
const db = require('./db');
const { hashPassword } = require('./auth');

// one-time tidy-up of an existing database (safe to run on every start: it only touches old test data)
async function cleanup() {
  try {
    // test orders made while building the site (placed before 30 Nov 2026) on top of the 3 story orders 1040-1042
    const old = "SELECT orderID FROM Orders WHERE orderID > 1042 AND orderDate < '2026-11-30 00:00:00'";
    for (const t of ['Reviews', 'Deliveries', 'Payments', 'OrderItems']) await db.query(`DELETE FROM ${t} WHERE orderID IN (${old})`);
    await db.query(`DELETE FROM Orders WHERE orderID IN (${old})`);
    // supermarkets and pharmacies are not part of the diagrams (restaurants and menus only)
    const shops = "SELECT restaurantID FROM Restaurants WHERE restaurantID IN (6,7,8,9) AND type IN ('Supermarket','Hypermarket','Pharmacy') AND NOT EXISTS (SELECT 1 FROM Orders o WHERE o.restaurantID=Restaurants.restaurantID)";
    await db.query(`DELETE FROM MenuItems WHERE menuID IN (SELECT menuID FROM Menus WHERE restaurantID IN (${shops}))`);
    await db.query(`DELETE FROM Menus WHERE restaurantID IN (${shops})`);
    await db.query(`DELETE FROM Restaurants WHERE restaurantID IN (${shops})`);
    await db.query("DELETE FROM Users WHERE userID IN (12,13,14,15) AND email LIKE '%@talabat.demo' AND NOT EXISTS (SELECT 1 FROM Restaurants r WHERE r.ownerID=Users.userID)");
  } catch (e) { console.error('cleanup skipped:', e.message); }
}

async function seed() {
  if ((await db.query('SELECT COUNT(*) AS n FROM Users'))[0].n > 0) {
    // the admin password always follows the ADMIN_PASSWORD setting, so it can be changed later without touching the data
    if (process.env.ADMIN_PASSWORD) await db.query('UPDATE Users SET password=$1 WHERE userID=4', [hashPassword(process.env.ADMIN_PASSWORD)]);
    await cleanup();
    return;
  }
  const pw = hashPassword('demo1234');
  const adminPw = hashPassword(process.env.ADMIN_PASSWORD || 'demo1234');
  const U = (id, name, email, p) => db.query('INSERT INTO Users VALUES ($1,$2,$3,$4)', [id, name, email, p || pw]);
  await U(1, 'Ahmed Magdy', 'ahmed@talabat.demo');
  await U(2, 'Salma Youssef', 'salma@talabat.demo');
  await U(3, 'Omar Khaled', 'omar@talabat.demo');
  await U(4, 'Nour Hassan', 'admin@talabat.demo', adminPw);
  await U(5, 'Karim Fouad', 'karim@talabat.demo');
  await U(6, 'Mostafa Adel', 'mostafa@talabat.demo');
  const C = [[1, '12 El Nasr Street, Nasr City, Cairo', '01206969574'], [2, '8 Road 9, Maadi, Cairo', '01112223344'], [3, '21 Gameat El Dowal, Mohandessin', '01223334455']];
  for (const c of C) await db.query('INSERT INTO Customers VALUES ($1,$2,$3)', c);
  await db.query('INSERT INTO Admins VALUES (4,1)');
  await db.query('INSERT INTO DeliveryDrivers VALUES (5,1,FALSE,\'01001112233\',\'29801011234567\',\'MOTORBIKE\',TRUE)');
  await db.query('INSERT INTO DeliveryDrivers VALUES (6,2,TRUE,\'01155667788\',\'29905051234568\',\'BICYCLE\',TRUE)');

  // id, name, nameAr, type, typeAr, location, locationAr, fee, image, owner email
  const R = [
    [1, 'Pizza Hut', 'بيتزا هت', 'Pizza', 'بيتزا', 'Nasr City', 'مدينة نصر', 20, 'pizza', 'pizzahut'],
    [2, 'KFC', 'كنتاكي', 'Fried Chicken', 'دجاج مقلي', 'Heliopolis', 'مصر الجديدة', 18, 'chicken', 'kfc'],
    [3, 'Zooba', 'زوبا', 'Egyptian', 'مصري', 'Zamalek', 'الزمالك', 15, 'koshari', 'zooba'],
    [4, 'Kazaz', 'كزاز', 'Shawarma', 'شاورما', 'Nasr City', 'مدينة نصر', 12, 'shawarma', 'kazaz'],
    [5, "McDonald's", 'ماكدونالدز', 'Burgers', 'برجر', 'Maadi', 'المعادي', 18, 'burger', 'mcdonalds'],
  ];
  let uid = 7;
  for (const r of R) {
    await U(uid, r[1] + ' Manager', r[9] + '@talabat.demo');
    await db.query('INSERT INTO Restaurants VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], uid]);
    await db.query("INSERT INTO Menus VALUES ($1,$1,'2026-11-01')", [r[0]]);
    uid++;
  }
  // items: itemID, restaurant(menu), name, nameAr, price, available. IDs 1-12 are the same as the SQL Server script.
  const I = [
    [1, 1, 'Margherita Pizza', 'بيتزا مارجريتا', 165, 1], [2, 1, 'Pepperoni Pizza', 'بيتزا بيبروني', 195, 1],
    [3, 1, 'Chicken BBQ Pizza', 'بيتزا دجاج باربكيو', 210, 0], [4, 1, 'Cheesy Bites', 'تشيزي بايتس', 95, 1], [5, 1, 'Pepsi 1L', 'بيبسي 1 لتر', 30, 1],
    [6, 2, 'Original Recipe 2 pcs', 'قطعتين أوريجينال', 145, 1], [7, 2, 'Zinger Burger', 'زنجر برجر', 125, 1], [8, 2, 'French Fries', 'بطاطس مقلية', 40, 1],
    [9, 3, 'Koshari Bowl', 'طبق كشري', 75, 1], [10, 3, 'Hawawshi', 'حواوشي', 110, 1],
    [11, 4, 'Beef Shawarma Sandwich', 'ساندوتش شاورما لحم', 85, 1], [12, 4, 'Shawarma Plate', 'طبق شاورما', 165, 1],
    [13, 5, 'Big Mac Meal', 'وجبة بيج ماك', 170, 1], [14, 5, 'McChicken', 'ماك تشيكن', 115, 1], [15, 5, 'Chicken Nuggets 9 pcs', 'ناجتس دجاج 9 قطع', 105, 1]
  ];
  for (const i of I) await db.query('INSERT INTO MenuItems VALUES ($1,$2,$3,$4,$5,$6)', [i[0], i[1], i[2], i[3], i[4], !!i[5]]);
  await db.query("INSERT INTO PromoCodes VALUES ('WELCOME15',15,'2027-12-31')");
  await db.query("INSERT INTO PromoCodes VALUES ('SAVE10',10,'2027-06-30')");

  const nid = async (s) => (await db.query(`SELECT nextval('${s}') AS n`))[0].n;
  // 1040 cancelled, 1041 delivered, 1042 the story order (on the way)
  const o40 = await nid('order_seq'), o41 = await nid('order_seq'), o42 = await nid('order_seq');
  const O = (id, c, r, promo, date, st, total, acc, prep, ready) => db.query('INSERT INTO Orders VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [id, c, r, promo, date, st, total, acc, prep, ready]);
  await O(o40, 2, 3, null, '2026-11-27 14:10', 'CANCELLED', 90, null, null, null);
  await O(o41, 2, 2, null, '2026-11-28 20:05', 'DELIVERED', 183, '2026-11-28 20:07', '2026-11-28 20:10', '2026-11-28 20:25');
  await O(o42, 1, 1, 'WELCOME15', '2026-11-29 19:22', 'OUT_FOR_DELIVERY', 241, '2026-11-29 19:24', '2026-11-29 19:28', '2026-11-29 19:41');
  const OI = [[o40, 9, 1, 75], [o41, 7, 1, 125], [o41, 8, 1, 40], [o42, 1, 1, 165], [o42, 4, 1, 95]];
  for (const x of OI) await db.query('INSERT INTO OrderItems VALUES ($1,$2,$3,$4)', x);
  const P = [[o40, 90, 'CARD', 'REFUNDED'], [o41, 183, 'CARD', 'PAID'], [o42, 241, 'CARD', 'PAID']];
  for (const p of P) await db.query('INSERT INTO Payments VALUES ($1,$2,$3,$4,$5,$6)', [await nid('payment_seq'), ...p, p[2] === 'CARD' ? '4242' : null]);
  const D = [
    [o40, null, '8 Road 9, Maadi, Cairo', 'WAITING', null, null, null],
    [o41, 6, '8 Road 9, Maadi, Cairo', 'DELIVERED', '2026-11-28 20:26', '2026-11-28 20:30', '2026-11-28 20:48'],
    [o42, 5, '12 El Nasr Street, Nasr City, Cairo', 'ON_THE_WAY', '2026-11-29 19:42', '2026-11-29 19:44', null]
  ];
  for (const d of D) await db.query('INSERT INTO Deliveries VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [await nid('delivery_seq'), ...d]);
  await db.query('INSERT INTO Reviews VALUES ($1,$2,2,5,$3)', [await nid('review_seq'), o41, 'Hot and fast']);
}
module.exports = { seed };
