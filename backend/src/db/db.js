const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const logger = require('../logger');

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  logger.warn('DATABASE_URL is not set.');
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
  logger.error({ err: err.message }, 'Unexpected PostgreSQL pool error');
});

async function query(text, params) {
  return pool.query(text, params);
}

async function checkDbHealth() {
  await pool.query('SELECT 1');
  return true;
}

const SEED_USERS = [
  {
    username: 'creator1',
    email: 'creator1@pepbrands.internal',
    password: 'Creator1@2026',
    roles: ['CREATOR'],
  },
  {
    username: 'creator2',
    email: 'creator2@pepbrands.internal',
    password: 'Creator2@2026',
    roles: ['CREATOR'],
  },
  {
    username: 'approver1',
    email: 'approver1@pepbrands.internal',
    password: 'Approver1@2026',
    roles: ['APPROVER'],
  },
  {
    username: 'lead1',
    email: 'lead1@pepbrands.internal',
    password: 'Lead1@2026',
    roles: ['CREATOR', 'APPROVER'],
  },
];

async function initSchemaAndSeed() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(schemaSql);

  for (const user of SEED_USERS) {
    const passwordHash = await bcrypt.hash(user.password, 10);
    await pool.query(
      `INSERT INTO users (username, email, password_hash, roles)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO NOTHING`,
      [user.username, user.email, passwordHash, user.roles]
    );
  }
}

module.exports = {
  pool,
  query,
  checkDbHealth,
  initSchemaAndSeed,
  SEED_USERS,
};
