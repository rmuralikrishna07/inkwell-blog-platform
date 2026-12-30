const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { db, dbPath } = require('./db');

const COOKIE_NAME = 'inkwell_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function getSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  if (dbPath === ':memory:') {
    if (!global.__inkwellMemSecret) {
      global.__inkwellMemSecret = crypto.randomBytes(32).toString('hex');
    }
    return global.__inkwellMemSecret;
  }
  const secretPath = path.join(path.dirname(dbPath), '.secret');
  if (fs.existsSync(secretPath)) {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  fs.mkdirSync(path.dirname(secretPath), { recursive: true });
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  return generated;
}

const TOKEN_SECRET = getSecret();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

function signToken(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyTokenSignature(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || !payload.jti || !payload.sub || !payload.exp) return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function cleanupExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

function createSession(userId) {
  cleanupExpiredSessions();
  const tokenId = crypto.randomBytes(24).toString('hex');
  const expiresAtMs = Date.now() + SESSION_TTL_MS;
  const expiresAtIso = new Date(expiresAtMs).toISOString();

  db.prepare('INSERT INTO sessions (token_id, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenId,
    userId,
    expiresAtIso
  );

  const token = signToken({
    sub: userId,
    jti: tokenId,
    iat: Math.floor(Date.now() / 1000),
    exp: expiresAtMs,
  });

  return { token, tokenId, expiresAtIso };
}

function revokeSession(tokenId) {
  if (!tokenId) return;
  db.prepare('DELETE FROM sessions WHERE token_id = ?').run(tokenId);
}

function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];
  return null;
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    bio: row.bio,
    avatarColor: row.avatar_color,
    createdAt: row.created_at,
  };
}

function resolveSession(req) {
  const token = extractToken(req);
  if (!token) return null;
  const payload = verifyTokenSignature(token);
  if (!payload) return null;

  const session = db
    .prepare(
      `SELECT s.token_id, s.expires_at,
              u.id, u.username, u.email, u.display_name, u.bio, u.avatar_color, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_id = ? AND u.id = ?`
    )
    .get(payload.jti, payload.sub);

  if (!session) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    revokeSession(session.token_id);
    return null;
  }

  return {
    tokenId: session.token_id,
    user: publicUser(session),
  };
}

function optionalAuth(req, _res, next) {
  const session = resolveSession(req);
  if (session) {
    req.user = session.user;
    req.tokenId = session.tokenId;
  } else {
    req.user = null;
    req.tokenId = null;
  }
  next();
}

function requireAuth(req, res, next) {
  const session = resolveSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  req.user = session.user;
  req.tokenId = session.tokenId;
  next();
}

function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  });
}

const AVATAR_COLORS = [
  '#C2410C',
  '#0F766E',
  '#1D4ED8',
  '#7C3AED',
  '#BE123C',
  '#B45309',
  '#047857',
  '#334155',
];

module.exports = {
  COOKIE_NAME,
  AVATAR_COLORS,
  hashPassword,
  verifyPassword,
  createSession,
  revokeSession,
  publicUser,
  optionalAuth,
  requireAuth,
  setSessionCookie,
  clearSessionCookie,
};
