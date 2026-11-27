const pino = require('pino');

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  timestamp: pino.stdTimeFunctions.isoTime,
  base: {
    env: process.env.APP_ENV || 'development',
  },
  redact: {
    paths: ['req.headers.authorization', 'password', 'password_hash'],
    censor: '[REDACTED]',
  },
});

module.exports = logger;
