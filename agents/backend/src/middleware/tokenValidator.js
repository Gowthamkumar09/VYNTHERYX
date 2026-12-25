// Middleware to validate GitHub tokens (JWT or PAT) in Authorization header
// Rejects missing, malformed, or expired tokens and ensures tokens are not logged.

const logger = require('../../utils/logger'); // Adjust path as needed

function isJwt(token) {
  // Simple JWT format check: three base64url parts separated by dots
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}

function isPat(token) {
  // GitHub Personal Access Tokens are typically 40 alphanumeric characters
  return /^[a-zA-Z0-9]{40}$/.test(token);
}

function decodeJwtPayload(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    return JSON.parse(payload);
  } catch (e) {
    return null;
  }
}

function tokenValidator(req, res, next) {
  const authHeader = req.headers['authorization'];
  if (!authHeader) {
    logger.warn('Authorization header missing');
    return res.status(400).json({ error: 'Authorization token required' });
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    logger.warn('Authorization header malformed');
    return res.status(400).json({ error: 'Invalid Authorization header format' });
  }

  const token = parts[1];

  // Do NOT log the token value itself
  logger.info('Validating GitHub token');

  if (isJwt(token)) {
    const payload = decodeJwtPayload(token);
    if (!payload) {
      logger.warn('JWT payload could not be decoded');
      return res.status(400).json({ error: 'Malformed JWT token' });
    }
    if (payload.exp && typeof payload.exp === 'number') {
      const now = Math.floor(Date.now() / 1000);
      if (payload.exp < now) {
        logger.warn('JWT token expired');
        return res.status(400).json({ error: 'Token has expired' });
      }
    }
    // Token looks valid
    req.githubToken = token; // store for downstream handlers
    return next();
  }

  if (isPat(token)) {
    // PATs have no exp claim; we just accept the format
    req.githubToken = token;
    return next();
  }

  logger.warn('Token format not recognized');
  return res.status(400).json({ error: 'Unsupported token format' });
}

module.exports = tokenValidator;
