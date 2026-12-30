const { db, uniqueSlug, autoExcerpt } = require('./db');
const { hashPassword } = require('./auth');

function seedIfEmpty() {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (countRow && countRow.count > 0) return false;

  const insertUser = db.prepare(`
    INSERT INTO users (username, email, display_name, bio, avatar_color, password_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const demoPassHash = hashPassword('Password123!');

  const elenaId = insertUser.run(
    'elena',
    'elena@inkwell.dev',
    'Elena Rostova',
    'Staff frontend engineer writing about calm software, typography, and resilient web systems.',
    '#C2410C',
    demoPassHash,
    '2026-12-01T09:15:00.000Z'
  ).lastInsertRowid;

  const marcusId = insertUser.run(
    'marcus',
    'marcus@inkwell.dev',
    'Marcus Vance',
    'Backend architect exploring SQLite, local-first tools, and minimalist API design.',
    '#0F766E',
    demoPassHash,
    '2026-12-03T11:30:00.000Z'
  ).lastInsertRowid;

  const priyaId = insertUser.run(
    'priya',
    'priya@inkwell.dev',
    'Priya Nair',
    'Product designer & essayist focused on reading experiences, accessibility, and editorial craft.',
    '#1D4ED8',
    demoPassHash,
    '2026-12-05T14:20:00.000Z'
  ).lastInsertRowid;

  const insertPost = db.prepare(`
    INSERT INTO posts (slug, title, excerpt, content, cover_theme, tags, published, author_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const postsData = [
    {
      title: 'Why Small, Thoughtful Software Lasts Longer',
      cover_theme: 'terracotta',
      tags: ['Engineering', 'Design', 'Philosophy'],
      author_id: elenaId,
      created_at: '2026-12-27T10:00:00.000Z',
      content: `Most software projects don't fail because they lack features. They collapse under the weight of accidental complexity added in the name of "maybe we'll need this someday."

When you build a tool with a clear boundary—one that respects the reader's attention and the maintainer's weekend—something surprising happens: people actually trust it.

## Three Principles of Calm Architecture

1. **Choose boring storage first.** A single well-indexed SQLite database handles far more traffic than most teams expect, with zero operational drama.
2. **Keep interactions reversible.** Editing a post, undoing a draft publish, or moderating a comment should feel instant and forgiving.
3. **Design for reading, not just scanning.** Comfortable line length, warm paper contrast, and restrained accents invite people to finish what they opened.

> "Simplicity is about subtracting the obvious and adding the meaningful." — John Maeda

The next time you reach for a heavy abstraction, ask whether a clear function and a direct SQL query would explain the intent better. Future you—reading the codebase six months from now—will be grateful.

## A Practical Checklist

- Can a new contributor run the entire stack in under a minute?
- Are errors written for humans instead of stack-trace decoders?
- Does the UI stay legible when JavaScript bundles are small and fast?

If the answer to all three is yes, you're already ahead of the curve.`,
    },
    {
      title: 'Zero-Dependency SQLite in Modern Node.js',
      cover_theme: 'teal',
      tags: ['Backend', 'SQLite', 'Node.js'],
      author_id: marcusId,
      created_at: '2026-12-24T15:40:00.000Z',
      content: `For years, adding SQLite to a Node.js backend meant wrestling with native C++ addons and platform-specific binaries whenever Node bumped a major version. With the built-in \`node:sqlite\` module, that friction simply disappears.

## Opening a Database Safely

Here is the minimal setup I now start every side project and internal service with:

\`\`\`js
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync('./data/blog.db');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
\`\`\`

Enabling **WAL mode** allows concurrent readers alongside a writer, and **foreign keys** guarantee that deleting a post automatically cleans up its comments and likes.

## Always Parameterize Queries

Never concatenate user input into SQL strings. Prepared statements are both faster and immune to SQL injection:

\`\`\`js
const post = db
  .prepare('SELECT id, title, slug FROM posts WHERE slug = ?')
  .get(userSlug);
\`\`\`

### When Should You Graduate Beyond SQLite?

When you genuinely need multi-region write scaling or dozens of independent write-heavy worker nodes. Until then, a single file you can back up with one command is remarkably hard to beat.`,
    },
    {
      title: 'Designing Comment Sections People Actually Enjoy Using',
      cover_theme: 'cobalt',
      tags: ['Design', 'Community', 'UX'],
      author_id: priyaId,
      created_at: '2026-12-20T09:05:00.000Z',
      content: `Comment sections have a reputation problem. Too often they are treated as an afterthought squeezed below a newsletter popup—cramped, visually noisy, and frustrating to navigate.

Good conversation is the difference between a static archive and a living publication.

## Small Details That Shape Tone

- **Show real context.** Clear timestamps, subtle author badges, and distinct visual hierarchy make long threads effortless to follow.
- **Make replies feel lightweight.** Inline reply composers keep readers anchored to the thought they're responding to instead of scrolling back to the top.
- **Give people control.** Allowing commenters to fix a typo immediately—and letting authors remove spam cleanly—raises the baseline quality of every discussion.

> Typography sets the room's lighting before a single word is read.

When a discussion space looks calm and deliberate, readers naturally write more thoughtful responses. Try giving your comments the same typographic care as your headline.`,
    },
    {
      title: 'A Field Guide to Writing Technical Posts Worth Bookmarking',
      cover_theme: 'amber',
      tags: ['Writing', 'Engineering'],
      author_id: elenaId,
      created_at: '2026-12-16T18:10:00.000Z',
      content: `The best technical essays share one trait: they respect what the reader already knows while refusing to skip the step that actually confused the author.

## Start With the Tension

Don't open with a dictionary definition of the framework. Open with the bug that cost you an afternoon, the assumption that turned out to be false, or the surprising benchmark result.

## Structure That Earns Attention

1. **The Problem** — One concrete paragraph describing what broke or felt clumsy.
2. **The Exploration** — Briefly mention what didn't work and why.
3. **The Solution** — Clean code snippets with just enough explanation to adapt them.
4. **The Trade-offs** — Every decision gives something up; naming it builds instant credibility.

Read your draft aloud once before hitting publish. Every sentence that makes you stumble is a sentence your reader would skim past.`,
    },
    {
      title: 'Building Secure Auth Without Over-Engineering It',
      cover_theme: 'plum',
      tags: ['Security', 'Backend', 'API'],
      author_id: marcusId,
      created_at: '2026-12-12T12:00:00.000Z',
      content: `Authentication is one of those areas where rolling weird custom crypto is a terrible idea—yet modern Node.js standard libraries give you rock-solid primitives right out of the box.

## Passwords With Per-User Salts

Using \`crypto.scryptSync\` with a fresh 16-byte random salt per user makes rainbow tables useless and slows brute-force attacks considerably. Verification should always use \`crypto.timingSafeEqual\` to avoid subtle timing leaks.

## Revocable Sessions

Purely stateless tokens look convenient until a user clicks **Sign out** and expects their old session to stop working immediately. Storing a lightweight \`sessions\` row keyed by the token's random \`jti\` gives you:

- Instant logout revocation
- Auditability of active sessions
- The convenience of standard **HttpOnly, SameSite=Lax** cookies alongside Bearer header support for API clients

Security doesn't have to be sprawling to be thorough—just disciplined about the fundamentals.`,
    },
  ];

  const postIds = [];
  for (const p of postsData) {
    const slug = uniqueSlug(p.title);
    const excerpt = autoExcerpt(p.content, 175);
    const info = insertPost.run(
      slug,
      p.title,
      excerpt,
      p.content,
      p.cover_theme,
      JSON.stringify(p.tags),
      1,
      p.author_id,
      p.created_at,
      p.created_at
    );
    postIds.push(Number(info.lastInsertRowid));
  }

  // Seed likes
  const insertLike = db.prepare(
    'INSERT OR IGNORE INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)'
  );
  insertLike.run(postIds[0], marcusId, '2026-12-27T11:00:00.000Z');
  insertLike.run(postIds[0], priyaId, '2026-12-27T12:20:00.000Z');
  insertLike.run(postIds[1], elenaId, '2026-12-25T08:00:00.000Z');
  insertLike.run(postIds[1], priyaId, '2026-12-25T10:15:00.000Z');
  insertLike.run(postIds[2], elenaId, '2026-12-21T09:45:00.000Z');
  insertLike.run(postIds[3], marcusId, '2026-12-17T14:00:00.000Z');
  insertLike.run(postIds[4], elenaId, '2026-12-13T16:30:00.000Z');
  insertLike.run(postIds[4], priyaId, '2026-12-13T18:00:00.000Z');

  // Seed threaded comments
  const insertComment = db.prepare(`
    INSERT INTO comments (post_id, author_id, parent_id, content, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const c1 = insertComment.run(
    postIds[0],
    marcusId,
    null,
    'The point about boring storage resonates deeply. We replaced three fragile services with one WAL-mode SQLite file last quarter and cut p99 latency in half.',
    '2026-12-27T12:15:00.000Z',
    '2026-12-27T12:15:00.000Z'
  ).lastInsertRowid;

  insertComment.run(
    postIds[0],
    elenaId,
    c1,
    'That is awesome to hear! Simplicity pays compounding interest every single week after launch.',
    '2026-12-27T13:02:00.000Z',
    '2026-12-27T13:02:00.000Z'
  );

  insertComment.run(
    postIds[0],
    priyaId,
    null,
    'Also love the emphasis on reading comfort—warm off-white backgrounds reduce eye strain so much compared to stark #FFFFFF.',
    '2026-12-28T09:40:00.000Z',
    '2026-12-28T09:40:00.000Z'
  );

  const c2 = insertComment.run(
    postIds[1],
    priyaId,
    null,
    'Do you usually run busy_timeout alongside WAL mode? I noticed that avoids almost all transient lock errors during bursts.',
    '2026-12-25T10:30:00.000Z',
    '2026-12-25T10:30:00.000Z'
  ).lastInsertRowid;

  insertComment.run(
    postIds[1],
    marcusId,
    c2,
    'Always! Setting PRAGMA busy_timeout = 5000 is the first line right after enabling foreign keys.',
    '2026-12-25T11:12:00.000Z',
    '2026-12-25T11:12:00.000Z'
  );

  insertComment.run(
    postIds[2],
    elenaId,
    null,
    'Inline replies are underrated. Never forcing the reader to lose their scroll position makes discussions feel twice as natural.',
    '2026-12-21T16:20:00.000Z',
    '2026-12-21T16:20:00.000Z'
  );

  insertComment.run(
    postIds[4],
    elenaId,
    null,
    'Adding a lightweight sessions table for immediate logout revocation is the exact sweet spot between stateless JWTs and heavy Redis setups.',
    '2026-12-13T19:05:00.000Z',
    '2026-12-13T19:05:00.000Z'
  );

  return true;
}

module.exports = { seedIfEmpty };
