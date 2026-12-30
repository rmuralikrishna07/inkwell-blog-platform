const express = require('express');
const { db, uniqueSlug, parseTags, estimateReadingMinutes, autoExcerpt } = require('../db');
const { optionalAuth, requireAuth } = require('../auth');

const router = express.Router();

const COVER_THEMES = ['terracotta', 'teal', 'cobalt', 'amber', 'plum', 'slate'];

function formatPost(row, currentUserId = null, includeContent = true) {
  if (!row) return null;
  const tags = parseTags(row.tags);
  const likeRow = db
    .prepare('SELECT COUNT(*) AS count FROM post_likes WHERE post_id = ?')
    .get(row.id);
  const commentRow = db
    .prepare('SELECT COUNT(*) AS count FROM comments WHERE post_id = ?')
    .get(row.id);
  const likedRow = currentUserId
    ? db
        .prepare('SELECT 1 AS liked FROM post_likes WHERE post_id = ? AND user_id = ?')
        .get(row.id, currentUserId)
    : null;

  const formatted = {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt || autoExcerpt(row.content),
    coverTheme: COVER_THEMES.includes(row.cover_theme) ? row.cover_theme : 'terracotta',
    tags,
    published: Boolean(row.published),
    readingMinutes: estimateReadingMinutes(row.content),
    likesCount: Number(likeRow?.count || 0),
    commentsCount: Number(commentRow?.count || 0),
    likedByMe: Boolean(likedRow),
    author: {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      bio: row.author_bio,
      avatarColor: row.author_avatar_color,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  if (includeContent) {
    formatted.content = row.content;
  }
  return formatted;
}

const BASE_POST_SELECT = `
  SELECT p.*,
         u.username AS author_username,
         u.display_name AS author_display_name,
         u.bio AS author_bio,
         u.avatar_color AS author_avatar_color,
         (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = p.id) AS likes_count,
         (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count
  FROM posts p
  JOIN users u ON u.id = p.author_id
`;

// GET /api/posts/tags (alias mounted before :idOrSlug)
router.get('/tags', (_req, res) => {
  const rows = db.prepare('SELECT tags FROM posts WHERE published = 1').all();
  const counts = new Map();
  for (const row of rows) {
    for (const tag of parseTags(row.tags)) {
      const key = tag.toLowerCase();
      if (!counts.has(key)) {
        counts.set(key, { name: tag, count: 0 });
      }
      counts.get(key).count += 1;
    }
  }
  const tags = Array.from(counts.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return res.json({ tags });
});

// GET /api/posts/mine — current user's published posts & drafts
router.get('/mine', requireAuth, (req, res) => {
  const rows = db
    .prepare(`${BASE_POST_SELECT} WHERE p.author_id = ? ORDER BY p.updated_at DESC`)
    .all(req.user.id);

  const posts = rows.map((row) => formatPost(row, req.user.id, false));
  const stats = {
    total: posts.length,
    published: posts.filter((p) => p.published).length,
    drafts: posts.filter((p) => !p.published).length,
    likes: posts.reduce((sum, p) => sum + p.likesCount, 0),
    comments: posts.reduce((sum, p) => sum + p.commentsCount, 0),
  };

  return res.json({ posts, stats });
});

// GET /api/posts — public feed with search, tag, author, sort, pagination
router.get('/', optionalAuth, (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const tag = String(req.query.tag ?? '').trim().toLowerCase();
  const author = String(req.query.author ?? '').trim().toLowerCase();
  const sort = String(req.query.sort ?? 'newest').toLowerCase();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));

  const conditions = ['p.published = 1'];
  const params = [];

  if (q) {
    conditions.push('(p.title LIKE ? OR p.excerpt LIKE ? OR p.content LIKE ? OR p.tags LIKE ? OR u.display_name LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }

  if (author) {
    conditions.push('LOWER(u.username) = ?');
    params.push(author);
  }

  let orderBy = 'p.created_at DESC';
  if (sort === 'oldest') orderBy = 'p.created_at ASC';
  else if (sort === 'popular') orderBy = 'likes_count DESC, p.created_at DESC';
  else if (sort === 'discussed') orderBy = 'comments_count DESC, p.created_at DESC';

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const allRows = db.prepare(`${BASE_POST_SELECT} ${whereClause} ORDER BY ${orderBy}`).all(...params);

  // Filter tag accurately using parsed JSON array
  const filteredRows = tag
    ? allRows.filter((row) => parseTags(row.tags).some((t) => t.toLowerCase() === tag))
    : allRows;

  const total = filteredRows.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;
  const pageRows = filteredRows.slice(start, start + limit);

  return res.json({
    posts: pageRows.map((row) => formatPost(row, req.user?.id || null, false)),
    pagination: {
      page: safePage,
      limit,
      total,
      totalPages,
    },
  });
});

// GET /api/posts/:idOrSlug — single post detail
router.get('/:idOrSlug', optionalAuth, (req, res) => {
  const param = String(req.params.idOrSlug).trim();
  const isNumeric = /^\d+$/.test(param);

  const row = isNumeric
    ? db.prepare(`${BASE_POST_SELECT} WHERE p.id = ?`).get(Number(param))
    : db.prepare(`${BASE_POST_SELECT} WHERE p.slug = ?`).get(param);

  if (!row) {
    return res.status(404).json({ error: 'Story not found.' });
  }

  if (!row.published && (!req.user || req.user.id !== row.author_id)) {
    return res.status(404).json({ error: 'Story not found.' });
  }

  return res.json({ post: formatPost(row, req.user?.id || null, true) });
});

// POST /api/posts — create post
router.post('/', requireAuth, (req, res) => {
  const title = String(req.body?.title ?? '').trim();
  const content = String(req.body?.content ?? '').trim();
  const rawExcerpt = String(req.body?.excerpt ?? '').trim();
  const tags = parseTags(req.body?.tags ?? []);
  const published = req.body?.published === false ? 0 : 1;
  const coverTheme = COVER_THEMES.includes(req.body?.coverTheme)
    ? req.body.coverTheme
    : 'terracotta';

  if (title.length < 3 || title.length > 140) {
    return res.status(400).json({ error: 'Title must be between 3 and 140 characters.' });
  }
  if (content.length < 10) {
    return res.status(400).json({ error: 'Story content must be at least 10 characters long.' });
  }
  if (content.length > 100000) {
    return res.status(400).json({ error: 'Story content exceeds the maximum length.' });
  }
  if (rawExcerpt.length > 320) {
    return res.status(400).json({ error: 'Excerpt must be 320 characters or fewer.' });
  }

  const slug = uniqueSlug(title);
  const excerpt = rawExcerpt || autoExcerpt(content);
  const now = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO posts (slug, title, excerpt, content, cover_theme, tags, published, author_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(slug, title, excerpt, content, coverTheme, JSON.stringify(tags), published, req.user.id, now, now);

  const created = db.prepare(`${BASE_POST_SELECT} WHERE p.id = ?`).get(Number(info.lastInsertRowid));
  return res.status(201).json({ post: formatPost(created, req.user.id, true) });
});

// PUT /api/posts/:id — edit post (owner only)
router.put('/:id', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: 'Invalid post ID.' });
  }

  const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!existing) {
    return res.status(404).json({ error: 'Story not found.' });
  }
  if (existing.author_id !== req.user.id) {
    return res.status(403).json({ error: 'You do not have permission to edit this story.' });
  }

  const title = req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
  const content = req.body?.content !== undefined ? String(req.body.content).trim() : existing.content;
  const rawExcerpt =
    req.body?.excerpt !== undefined ? String(req.body.excerpt).trim() : existing.excerpt;
  const tags =
    req.body?.tags !== undefined ? parseTags(req.body.tags) : parseTags(existing.tags);
  const published =
    req.body?.published !== undefined ? (req.body.published ? 1 : 0) : existing.published;
  const coverTheme =
    req.body?.coverTheme !== undefined && COVER_THEMES.includes(req.body.coverTheme)
      ? req.body.coverTheme
      : existing.cover_theme;

  if (title.length < 3 || title.length > 140) {
    return res.status(400).json({ error: 'Title must be between 3 and 140 characters.' });
  }
  if (content.length < 10) {
    return res.status(400).json({ error: 'Story content must be at least 10 characters long.' });
  }
  if (content.length > 100000) {
    return res.status(400).json({ error: 'Story content exceeds the maximum length.' });
  }
  if (rawExcerpt.length > 320) {
    return res.status(400).json({ error: 'Excerpt must be 320 characters or fewer.' });
  }

  // Keep existing slug stable if title unchanged; regenerate uniquely if title changed
  const slug = title === existing.title ? existing.slug : uniqueSlug(title, postId);
  const excerpt = rawExcerpt || autoExcerpt(content);
  const updatedAt = new Date().toISOString();

  db.prepare(
    `UPDATE posts
     SET slug = ?, title = ?, excerpt = ?, content = ?, cover_theme = ?, tags = ?, published = ?, updated_at = ?
     WHERE id = ?`
  ).run(slug, title, excerpt, content, coverTheme, JSON.stringify(tags), published, updatedAt, postId);

  const updated = db.prepare(`${BASE_POST_SELECT} WHERE p.id = ?`).get(postId);
  return res.json({ post: formatPost(updated, req.user.id, true) });
});

// DELETE /api/posts/:id — delete post (owner only)
router.delete('/:id', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: 'Invalid post ID.' });
  }

  const existing = db.prepare('SELECT id, author_id FROM posts WHERE id = ?').get(postId);
  if (!existing) {
    return res.status(404).json({ error: 'Story not found.' });
  }
  if (existing.author_id !== req.user.id) {
    return res.status(403).json({ error: 'You do not have permission to delete this story.' });
  }

  db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  return res.json({ ok: true, id: postId });
});

// POST /api/posts/:id/like — toggle like on published post
router.post('/:id/like', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: 'Invalid post ID.' });
  }

  const post = db.prepare('SELECT id, published, author_id FROM posts WHERE id = ?').get(postId);
  if (!post || (!post.published && post.author_id !== req.user.id)) {
    return res.status(404).json({ error: 'Story not found.' });
  }

  const existing = db
    .prepare('SELECT 1 AS liked FROM post_likes WHERE post_id = ? AND user_id = ?')
    .get(postId, req.user.id);

  let liked;
  if (existing) {
    db.prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?').run(postId, req.user.id);
    liked = false;
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)').run(postId, req.user.id);
    liked = true;
  }

  const countRow = db
    .prepare('SELECT COUNT(*) AS count FROM post_likes WHERE post_id = ?')
    .get(postId);

  return res.json({
    liked,
    likesCount: Number(countRow?.count || 0),
  });
});

module.exports = router;
module.exports.COVER_THEMES = COVER_THEMES;
