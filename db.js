// Database connection. On the hosting service DATABASE_URL points to PostgreSQL.
// Without it (local test only) a temporary in-memory database is used.
const fs = require('fs');
const path = require('path');

let pool;
if (process.env.DATABASE_URL) {
  const { Pool } = require('pg');
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: local ? false : { rejectUnauthorized: false } });
} else {
  const { newDb } = require('pg-mem');
  pool = new (newDb().adapters.createPg().Pool)();
  console.log('No DATABASE_URL: using a temporary test database (data is lost on restart).');
}

async function query(sql, params) { return (await pool.query(sql, params)).rows; }

// run several statements as one all-or-nothing step
async function transaction(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const q = async (sql, params) => (await c.query(sql, params)).rows;
    const r = await fn(q);
    await c.query('COMMIT');
    return r;
  } catch (e) { try { await c.query('ROLLBACK'); } catch (x) {} throw e; }
  finally { c.release(); }
}

async function createTables() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  const test = !process.env.DATABASE_URL; // the test database does not know DECIMAL(8,2)
  for (let stmt of sql.split(';')) {
    if (test) stmt = stmt.replace(/DECIMAL\(\d+,\d+\)/g, 'REAL');
    if (stmt.replace(/--.*$/gm, '').trim()) await pool.query(stmt);
  }
}
module.exports = { query, transaction, createTables };
