// Passwords (scrypt hash) and signed login cookies. No extra libraries.
const crypto = require('crypto');
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const h = crypto.scryptSync(pw, salt, 32);
  const s = Buffer.from(hash, 'hex');
  return s.length === h.length && crypto.timingSafeEqual(h, s);
}
function sign(text) { return crypto.createHmac('sha256', SECRET).update(text).digest('hex'); }
// cookie value = userID.expiry.signature
function makeSession(uid) {
  const body = uid + '.' + (Date.now() + 8 * 3600 * 1000);
  return body + '.' + sign(body);
}
function readSession(value) {
  if (!value) return null;
  const p = value.split('.');
  if (p.length !== 3 || sign(p[0] + '.' + p[1]) !== p[2] || Number(p[1]) < Date.now()) return null;
  return Number(p[0]);
}
module.exports = { hashPassword, checkPassword, makeSession, readSession };
