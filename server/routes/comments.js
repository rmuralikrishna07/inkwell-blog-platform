const express = require('express');
const { db } = require('../db');
const { optionalAuth, requireAuth } = require('../auth');

const router = express.Router();

const COMMENT_SELECT = `
  SELECT c.id, c.post_id, c.author_id, c.parent_id, c.content, c.created_at, c.updated_at,
         u.username AS author_username,
         u.display_name AS author_display_name,
         u.avatar_color AS author_avatar_color,
         p.author_id AS post_author_id
  FROM comments c
  JOIN users u ON u.id = c.author_id
  JOIN posts p ON p.id = c.post_id
`;

function formatComment(row, currentUserId = null) {
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    edited: row.updated_at !== row.created_at,
    isPostAuthor: row.author_id === row.post_author_id,
    canEdit: Boolean(currentUserId && currentUserId === row.author_id),
    canDelete: Boolean(
      currentUserId && (currentUserId === row.author_id || currentUserId === row.post_author_id)
    ),
    author: {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarColor: row.author_avatar_color,
    },
  };
}

// GET /api/posts/:postId/comments
router.get('/posts/:postId/comments', optionalAuth, (req, res) => {
  const postId = Number(req.params.postId);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: 'Invalid post ID.' });
  }

  const post = db.prepare('SELECT id, published, author_id FROM posts WHERE id = ?').get(postId);
  if (!post || (!post.published && (!req.user || req.user.id !== post.author_id))) {
    return res.status(404).json({ error: 'Story not found.' });
  }

  const rows = db
    .prepare(`${COMMENT_SELECT} WHERE c.post_id = ? ORDER BY c.created_at ASC, c.id ASC`)
    .all(postId);

  return res.json({
    comments: rows.map((row) => formatComment(row, req.user?.id || null)),
    total: rows.length,
  });
});

// POST /api/posts/:postId/comments
router.post('/posts/:postId/comments', requireAuth, (req, res) => {
  const postId = Number(req.params.postId);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: 'Invalid post ID.' });
  }

  const post = db.prepare('SELECT id, published, author_id FROM posts WHERE id = ?').get(postId);
  if (!post || (!post.published && req.user.id !== post.author_id)) {
    return res.status(404).json({ error: 'Story not found.' });
  }

  const content = String(req.body?.content ?? '').trim();
  const rawParentId = req.body?.parentId ?? null;
  let parentId = null;

  if (content.length < 1) {
    return res.status(400).json({ error: 'Comment cannot be empty.' });
  }
  if (content.length > 2000) {
    return res.status(400).json({ error: 'Comment must be 2,000 characters or fewer.' });
  }

  if (rawParentId !== null && rawParentId !== '' && rawParentId !== undefined) {
    const parsedParent = Number(rawParentId);
    if (!Number.isInteger(parsedParent) || parsedParent <= 0) {
      return res.status(400).json({ error: 'Invalid parent comment ID.' });
    }
    const parent = db
      .prepare('SELECT id, post_id FROM comments WHERE id = ?')
      .get(parsedParent);
    if (!parent || parent.post_id !== postId) {
      return res.status(404).json({ error: 'Parent comment not found on this story.' });
    }
    parentId = parsedParent;
  }

  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO comments (post_id, author_id, parent_id, content, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(postId, req.user.id, parentId, content, now, now);

  const created = db.prepare(`${COMMENT_SELECT} WHERE c.id = ?`).get(Number(info.lastInsertRowid));
  return res.status(201).json({ comment: formatComment(created, req.user.id) });
});

// PUT /api/comments/:id
router.put('/comments/:id', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  if (!Number.isInteger(commentId) || commentId <= 0) {
    return res.status(400).json({ error: 'Invalid comment ID.' });
  }

  const existing = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId);
  if (!existing) {
    return res.status(404).json({ error: 'Comment not found.' });
  }
  if (existing.author_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only edit your own comments.' });
  }

  const content = String(req.body?.content ?? '').trim();
  if (content.length < 1) {
    return res.status(400).json({ error: 'Comment cannot be empty.' });
  }
  if (content.length > 2000) {
    return res.status(400).json({ error: 'Comment must be 2,000 characters or fewer.' });
  }

  const updatedAt = new Date().toISOString();
  db.prepare('UPDATE comments SET content = ?, updated_at = ? WHERE id = ?').run(
    content,
    updatedAt,
    commentId
  );

  const updated = db.prepare(`${COMMENT_SELECT} WHERE c.id = ?`).get(commentId);
  return res.json({ comment: formatComment(updated, req.user.id) });
});

// DELETE /api/comments/:id (comment author OR post author)
router.delete('/comments/:id', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  if (!Number.isInteger(commentId) || commentId <= 0) {
    return res.status(400).json({ error: 'Invalid comment ID.' });
  }

  const existing = db
    .prepare(
      `SELECT c.id, c.author_id, c.post_id, p.author_id AS post_author_id
       FROM comments c
       JOIN posts p ON p.id = c.post_id
       WHERE c.id = ?`
    )
    .get(commentId);

  if (!existing) {
    return res.status(404).json({ error: 'Comment not found.' });
  }

  const allowed = existing.author_id === req.user.id || existing.post_author_id === req.user.id;
  if (!allowed) {
    return res.status(403).json({ error: 'You do not have permission to delete this comment.' });
  }

  db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);

  const remaining = db
    .prepare('SELECT COUNT(*) AS count FROM comments WHERE post_id = ?')
    .get(existing.post_id);

  return res.json({
    ok: true,
    id: commentId,
    remainingCount: Number(remaining?.count || 0),
  });
});

module.exports = router;
