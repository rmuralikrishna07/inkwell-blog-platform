# Inkwell — Blog Platform with Comments

A full-stack blogging platform built with **Node.js**, **Express 5**, **SQLite (`node:sqlite`)**, and a warm, editorial single-page frontend.

## Features

- **User Authentication & Profiles**
  - Register new accounts, sign in with email or username, and sign out with server-side session revocation.
  - Passwords hashed with `crypto.scryptSync` + per-user random salt and verified with `crypto.timingSafeEqual`.
  - Signed HMAC-SHA256 session tokens delivered via `HttpOnly`, `SameSite=Lax` cookies (also supports `Authorization: Bearer <token>` for API clients).
  - Edit display name, short bio, and avatar color.
- **Full Blog Post CRUD**
  - Create, preview, publish, save as draft, edit, and delete posts with strict ownership checks.
  - Safe, XSS-proof Markdown editor with formatting toolbar and live preview.
  - Custom cover themes, topic tags (up to 6 per story), automatic reading-time estimates, and automatic excerpts.
  - Search, topic filtering, author filtering, sorting (`Newest`, `Most liked`, `Most discussed`, `Oldest`), and pagination.
- **Threaded Comments & Engagement**
  - Post comments, nested inline replies, inline comment edits, and deletions (comment author or post owner moderation).
  - Toggle likes on stories and copy shareable links.
- **Author Dashboard (`/my-posts`)**
  - Overview stats (published count, drafts, total likes, total comments), status filter tabs, and quick publish/unpublish/edit/delete actions.
- **Light & Dark Themes**
  - Warm paper light mode and rich charcoal dark mode, persisted in `localStorage`.

## Tech Stack

- **Runtime**: Node.js `>=22.5.0` (verified on Node `v24.18.0`)
- **Backend**: Express 5 RESTful API
- **Database**: Built-in `node:sqlite` (`DatabaseSync`) with WAL mode, foreign key cascading, and automatic schema initialization & seeding
- **Frontend**: Vanilla HTML5, CSS3, and JavaScript SPA with History API routing

## Project Structure

```
blog-platform/
├── server/
│   ├── index.js          # App bootstrap, auto-seed, HTTP listener
│   ├── app.js            # Express app, middleware, routes, SPA fallback
│   ├── db.js             # SQLite schema, indexes, slug/tag/excerpt helpers
│   ├── auth.js           # Password hashing, JWT signing, session revocation
│   ├── seed.js           # Demo authors, posts, likes, and nested comments
│   └── routes/
│       ├── auth.js       # /api/auth/*
│       ├── posts.js      # /api/posts/* & /api/tags
│       └── comments.js   # /api/posts/:id/comments & /api/comments/:id
├── public/
│   ├── index.html        # App shell & modals
│   ├── styles.css        # Editorial light/dark design system
│   ├── markdown.js       # XSS-safe Markdown renderer
│   └── app.js            # SPA router, state, views, API client
├── test/
│   └── api.test.js       # Automated end-to-end REST API test suite
├── data/                 # Auto-created SQLite database & session secret
└── package.json
```

## Getting Started

1. **Install dependencies** (if not already installed):
   ```bash
   npm install
   ```
   *(On Windows PowerShell if script execution is disabled, run `npm.cmd install`.)*

2. **Start the server**:
   ```bash
   npm start
   ```
   Open **http://127.0.0.1:3000** in your browser.

   On first run, the database (`data/blog.db`) is automatically created and seeded with sample stories and discussions.

### Demo Accounts (Seeded Automatically)

All seeded demo authors share the password `Password123!`:
- `elena@inkwell.dev` (username: `elena`)
- `marcus@inkwell.dev` (username: `marcus`)
- `priya@inkwell.dev` (username: `priya`)

### Running Automated API Tests

```bash
npm test
```
Uses an isolated in-memory SQLite database (`DB_PATH=:memory:`) so your local `data/blog.db` is untouched.

## RESTful API Reference

### Health
- `GET /api/health` — server & database status

### Authentication
- `POST /api/auth/register` — `{ username, email, displayName, password }`
- `POST /api/auth/login` — `{ identifier, password }`
- `POST /api/auth/logout` — revokes active session & clears cookie
- `GET /api/auth/me` — returns authenticated user *(auth required)*
- `PUT /api/auth/profile` — `{ displayName, bio, avatarColor }` *(auth required)*

### Posts & Tags
- `GET /api/posts` — query params: `q`, `tag`, `author`, `sort`, `page`, `limit`
- `GET /api/tags` — tags with published post counts
- `GET /api/posts/mine` — current author's published posts, drafts & stats *(auth required)*
- `GET /api/posts/:idOrSlug` — full post detail (drafts visible only to author)
- `POST /api/posts` — `{ title, excerpt, content, tags, coverTheme, published }` *(auth required)*
- `PUT /api/posts/:id` — edit post *(owner only)*
- `DELETE /api/posts/:id` — delete post & cascade comments/likes *(owner only)*
- `POST /api/posts/:id/like` — toggle like on post *(auth required)*

### Comments
- `GET /api/posts/:postId/comments` — list all comments for a post
- `POST /api/posts/:postId/comments` — `{ content, parentId? }` *(auth required)*
- `PUT /api/comments/:id` — `{ content }` *(owner only)*
- `DELETE /api/comments/:id` — delete comment & nested replies *(comment author or post owner)*
