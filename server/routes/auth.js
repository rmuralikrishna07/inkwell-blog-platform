const express = require('express');
const { db } = require('../db');
const {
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
} = require('../auth');

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,30}$/;

function pickAvatarColor(seedText) {
  let hash = 0;
  for (let i = 0; i < seedText.length; i += 1) {
    hash = (hash * 31 + seedText.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

// POST /api/auth/register
router.post('/register', (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const displayName = String(req.body?.displayName ?? '').trim() || username;
  const password = String(req.body?.password ?? '');
  const bio = String(req.body?.bio ?? '').trim().slice(0, 280);

  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({
      error: 'Username must be 3-30 characters and contain only letters, numbers, _, ., or -.',
    });
  }
  if (!EMAIL_RE.test(email) || email.length > 160) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (displayName.length < 2 || displayName.length > 60) {
    return res.status(400).json({ error: 'Display name must be between 2 and 60 characters.' });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
  }

  const existingUser = db
    .prepare('SELECT id, username, email FROM users WHERE username = ? OR email = ?')
    .get(username, email);

  if (existingUser) {
    const conflict =
      existingUser.email.toLowerCase() === email
        ? 'An account with this email already exists.'
        : 'That username is already taken.';
    return res.status(409).json({ error: conflict });
  }

  const passwordHash = hashPassword(password);
  const avatarColor = AVATAR_COLORS.includes(req.body?.avatarColor)
    ? req.body.avatarColor
    : pickAvatarColor(username);

  const info = db
    .prepare(
      `INSERT INTO users (username, email, display_name, bio, avatar_color, password_hash)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(username, email, displayName, bio, avatarColor, passwordHash);

  const userId = Number(info.lastInsertRowid);
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  const { token } = createSession(userId);

  setSessionCookie(res, token);
  return res.status(201).json({
    user: publicUser(userRow),
    token,
  });
});

// POST /api/auth/login
router.post('/login', (req, res) => {
  const identifier = String(req.body?.identifier ?? req.body?.email ?? req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');

  if (!identifier || !password) {
    return res.status(400).json({ error: 'Please provide your email/username and password.' });
  }

  const userRow = db
    .prepare('SELECT * FROM users WHERE email = ? OR username = ?')
    .get(identifier, identifier);

  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials. Please check your details and try again.' });
  }

  const { token } = createSession(userRow.id);
  setSessionCookie(res, token);
  return res.json({
    user: publicUser(userRow),
    token,
  });
});

// POST /api/auth/logout
router.post('/logout', optionalAuth, (req, res) => {
  if (req.tokenId) revokeSession(req.tokenId);
  clearSessionCookie(res);
  return res.json({ ok: true });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  return res.json({ user: req.user, avatarColors: AVATAR_COLORS });
});

// PUT /api/auth/profile
router.put('/profile', requireAuth, (req, res) => {
  const displayName = String(req.body?.displayName ?? req.user.displayName).trim();
  const bio = String(req.body?.bio ?? req.user.bio).trim();
  const avatarColor = String(req.body?.avatarColor ?? req.user.avatarColor).trim();

  if (displayName.length < 2 || displayName.length > 60) {
    return res.status(400).json({ error: 'Display name must be between 2 and 60 characters.' });
  }
  if (bio.length > 280) {
    return res.status(400).json({ error: 'Bio must be 280 characters or fewer.' });
  }
  const safeColor = AVATAR_COLORS.includes(avatarColor) ? avatarColor : req.user.avatarColor;

  db.prepare('UPDATE users SET display_name = ?, bio = ?, avatar_color = ? WHERE id = ?').run(
    displayName,
    bio,
    safeColor,
    req.user.id
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  return res.json({ user: publicUser(updated) });
});

module.exports = router;
