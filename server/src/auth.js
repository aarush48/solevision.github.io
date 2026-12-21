import jwt from 'jsonwebtoken';
import { JWT_SECRET, COOKIE_NAME, IS_PROD } from './config.js';
import { db } from './db.js';

export function signSession(user) {
  return jwt.sign({ sub: user.id, role: user.role, email: user.email, name: user.name }, JWT_SECRET, {
    expiresIn: '7d',
  });
}

export function setSessionCookie(res, token, req = null) {
  // Secure cookie on HTTPS (direct or through the trusted local proxy), or when forced by env.
  const https = !!req?.secure;
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD && (https || process.env.SOLEVISION_SECURE_COOKIES === '1'),
    maxAge: 7 * 24 * 3600 * 1000,
    path: '/',
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function publicUser(row) {
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role, created_at: row.created_at };
}

/** Attaches req.user when a valid session cookie or Bearer token exists. */
export function attachUser(req, _res, next) {
  req.user = null;
  let token = req.cookies?.[COOKIE_NAME];
  const header = req.headers.authorization;
  if (!token && header?.startsWith('Bearer ')) token = header.slice(7);
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
      if (user) req.user = publicUser(user);
    } catch {
      /* invalid / expired token -> anonymous */
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  next();
}
