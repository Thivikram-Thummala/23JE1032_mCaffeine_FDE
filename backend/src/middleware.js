const jwt = require('jsonwebtoken');
const { query } = require('./db/db');
const logger = require('./logger');

function hasRole(user, role) {
  return Array.isArray(user?.roles) && user.roles.includes(role);
}

async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      logger.error('JWT_SECRET is not configured');
      return res.status(500).json({ error: 'Server configuration error' });
    }

    let payload;
    try {
      payload = jwt.verify(token, jwtSecret);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    const userId = Number(payload.sub);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ error: 'Invalid token payload' });
    }

    const { rows } = await query(
      'SELECT id, username, email, roles FROM users WHERE id = $1',
      [userId]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'User account no longer exists' });
    }

    req.user = rows[0];
    return next();
  } catch (err) {
    logger.error({ err: err.message }, 'Authentication middleware error');
    return next(err);
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const authorized = allowedRoles.some((role) => hasRole(req.user, role));
    if (!authorized) {
      return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
    }

    return next();
  };
}

module.exports = {
  authenticate,
  requireRole,
  hasRole,
};
