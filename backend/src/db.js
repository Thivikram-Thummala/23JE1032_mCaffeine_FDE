const { Pool } = require('pg');

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.warn(`[${new Date().toISOString()}] Warning: DATABASE_URL is not set.`);
}

const isLocalDb =
  databaseUrl &&
  (databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1'));

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: isLocalDb ? false : { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error(`[${new Date().toISOString()}] Unexpected PostgreSQL pool error:`, err.message);
});

async function query(text, params) {
  return pool.query(text, params);
}

async function checkDbHealth() {
  await pool.query('SELECT 1');
  return true;
}

module.exports = {
  pool,
  query,
  checkDbHealth,
};
