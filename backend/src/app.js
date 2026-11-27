require('dotenv').config();
const express = require('express');
const cors = require('cors');
const logger = require('./logger');
const { checkDbHealth } = require('./db/db');
const authRoutes = require('./routes/authRoutes');
const poRoutes = require('./routes/poRoutes');

const app = express();

const allowedOrigin = process.env.CORS_ORIGIN || '*';
app.use(cors({ origin: allowedOrigin }));
app.use(express.json());

app.get('/', (req, res) => {
  res.json({
    service: 'po-approval-api',
    status: 'running',
    env: process.env.APP_ENV || 'development',
  });
});

app.get('/health', async (req, res) => {
  try {
    await checkDbHealth();
    res.status(200).json({
      status: 'ok',
      db: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error({ err: err.message }, 'Health check failed');
    res.status(503).json({
      status: 'error',
      db: 'unreachable',
      timestamp: new Date().toISOString(),
    });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/pos', poRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use((err, req, res, next) => {
  logger.error(
    { err: err.message, method: req.method, url: req.originalUrl },
    'Unhandled request error'
  );
  res.status(err.status || 500).json({
    error: err.status && err.status < 500 ? err.message : 'Something went wrong. Please try again.',
  });
});

const PORT = Number(process.env.PORT) || 5000;

if (require.main === module) {
  app.listen(PORT, () => {
    logger.info({ port: PORT }, 'Server listening');
  });
}

module.exports = app;
