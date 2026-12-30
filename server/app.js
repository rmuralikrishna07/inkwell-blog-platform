const path = require('node:path');
const express = require('express');
const { db } = require('./db');
const authRoutes = require('./routes/auth');
const postsRoutes = require('./routes/posts');
const commentsRoutes = require('./routes/comments');

const app = express();

app.disable('x-powered-by');

// Basic security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.use(express.json({ limit: '512kb' }));

// Health check
app.get('/api/health', (_req, res) => {
  const row = db.prepare('SELECT COUNT(*) AS users FROM users').get();
  return res.json({
    status: 'ok',
    database: 'connected',
    users: Number(row?.users || 0),
    timestamp: new Date().toISOString(),
  });
});

// REST API routes
app.use('/api/auth', authRoutes);
app.use('/api/posts', postsRoutes);
app.use('/api', commentsRoutes);

// Tag convenience alias
app.get('/api/tags', (req, res, next) => {
  req.url = '/tags';
  postsRoutes(req, res, next);
});

// Unknown API endpoint handler
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Serve frontend static assets
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir, { extensions: ['html'] }));

// Express 5 SPA fallback for client-side routes
app.get('/{*splat}', (_req, res) => {
  res.sendFile('index.html', { root: publicDir });
});

// Centralized error handler
app.use((err, _req, res, _next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload is too large.' });
  }
  console.error('[server error]', err);
  return res.status(500).json({ error: 'An unexpected server error occurred.' });
});

module.exports = app;
