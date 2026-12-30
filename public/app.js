(() => {
  'use strict';

  const { escapeHtml, renderMarkdown } = window.InkwellMarkdown;

  const COVER_THEMES = [
    { id: 'terracotta', label: 'Terracotta' },
    { id: 'teal', label: 'Deep Teal' },
    { id: 'cobalt', label: 'Cobalt' },
    { id: 'amber', label: 'Warm Amber' },
    { id: 'plum', label: 'Royal Plum' },
    { id: 'slate', label: 'Slate' },
  ];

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

  const state = {
    user: null,
    authLoaded: false,
    route: { name: 'home' },
    feed: {
      q: '',
      tag: '',
      author: '',
      sort: 'newest',
      page: 1,
      posts: [],
      tags: [],
      pagination: { page: 1, limit: 9, total: 0, totalPages: 1 },
    },
    mineFilter: 'all',
    editorDirty: false,
    selectedAvatarColor: AVATAR_COLORS[0],
  };

  const mainEl = document.getElementById('app-main');
  let searchTimer = null;
  let confirmResolver = null;
  let afterAuthCallback = null;

  // ── Utilities ─────────────────────────────────────────────

  async function api(path, options = {}) {
    const config = {
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
      ...options,
    };
    if (options.body && typeof options.body !== 'string') {
      config.body = JSON.stringify(options.body);
    }

    const res = await fetch(path, config);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function initials(name) {
    const parts = String(name || 'U').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function avatarHtml(user, size = 'sm') {
    const color = user?.avatarColor || '#C2410C';
    const label = escapeHtml(initials(user?.displayName || user?.username));
    return `<span class="avatar avatar-${size}" style="background:${escapeHtml(color)}">${label}</span>`;
  }

  function formatDate(iso) {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(iso));
    } catch {
      return '';
    }
  }

  function formatRelativeTime(iso) {
    if (!iso) return '';
    const diffMs = Date.now() - new Date(iso).getTime();
    const sec = Math.floor(diffMs / 1000);
    if (sec < 45) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day}d ago`;
    return formatDate(iso);
  }

  function showToast(message, type = 'info') {
    const stack = document.getElementById('toast-stack');
    const el = document.createElement('div');
    el.className = `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  function confirmDialog({ title = 'Are you sure?', message = 'This action cannot be undone.', okText = 'Delete' }) {
    return new Promise((resolve) => {
      confirmResolver = resolve;
      document.getElementById('confirm-title').textContent = title;
      document.getElementById('confirm-message').textContent = message;
      document.getElementById('confirm-ok').textContent = okText;
      openModal('confirm-modal');
    });
  }

  function openModal(id) {
    document.getElementById(id)?.classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
    if (id === 'confirm-modal' && confirmResolver) {
      confirmResolver(false);
      confirmResolver = null;
    }
    if (id === 'auth-modal') {
      afterAuthCallback = null;
    }
  }

  function setTheme(theme) {
    const safe = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', safe);
    try {
      localStorage.setItem('inkwell_theme', safe);
    } catch {
      // ignore storage errors
    }
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem('inkwell_theme');
    } catch {
      saved = null;
    }
    if (saved) {
      setTheme(saved);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      setTheme('dark');
    }
  }

  // ── Header / Auth UI ──────────────────────────────────────

  function updateHeader() {
    const guest = document.getElementById('header-guest');
    const userWrap = document.getElementById('header-user');
    const authOnlyLinks = document.querySelectorAll('.auth-only');

    if (state.user) {
      guest.classList.add('hidden');
      userWrap.classList.remove('hidden');
      authOnlyLinks.forEach((el) => el.classList.remove('hidden'));

      const av = document.getElementById('header-avatar');
      av.textContent = initials(state.user.displayName);
      av.style.background = state.user.avatarColor || '#C2410C';
      document.getElementById('dropdown-display-name').textContent = state.user.displayName;
      document.getElementById('dropdown-username').textContent = `@${state.user.username}`;
    } else {
      guest.classList.remove('hidden');
      userWrap.classList.add('hidden');
      authOnlyLinks.forEach((el) => el.classList.add('hidden'));
      document.getElementById('user-dropdown').classList.add('hidden');
    }

    document.querySelectorAll('.nav-link[data-nav]').forEach((link) => {
      const target = link.getAttribute('data-nav');
      link.classList.toggle('active', target === state.route.name);
    });
  }

  function openAuthModal(tab = 'login', callback = null) {
    afterAuthCallback = callback;
    switchAuthTab(tab);
    document.getElementById('auth-error').classList.add('hidden');
    openModal('auth-modal');
    setTimeout(() => {
      const targetId = tab === 'register' ? 'reg-display-name' : 'login-identifier';
      document.getElementById(targetId)?.focus();
    }, 30);
  }

  function switchAuthTab(tab) {
    const isRegister = tab === 'register';
    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      const active = btn.getAttribute('data-auth-tab') === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.getElementById('login-form').classList.toggle('hidden', isRegister);
    document.getElementById('register-form').classList.toggle('hidden', !isRegister);
    document.getElementById('auth-modal-title').textContent = isRegister ? 'Join Inkwell' : 'Welcome back';
    document.getElementById('auth-modal-subtitle').textContent = isRegister
      ? 'Create your free account to write stories and join discussions.'
      : 'Sign in to publish stories, like essays, and join conversations.';
    document.getElementById('auth-error').classList.add('hidden');
  }

  function openProfileModal() {
    if (!state.user) return;
    document.getElementById('user-dropdown').classList.add('hidden');
    document.getElementById('profile-error').classList.add('hidden');
    document.getElementById('profile-display-name').value = state.user.displayName;
    document.getElementById('profile-bio').value = state.user.bio || '';
    state.selectedAvatarColor = state.user.avatarColor || AVATAR_COLORS[0];
    renderAvatarSwatches();
    openModal('profile-modal');
  }

  function renderAvatarSwatches() {
    const row = document.getElementById('profile-color-swatches');
    row.innerHTML = AVATAR_COLORS.map(
      (color) =>
        `<button type="button" class="color-swatch ${color === state.selectedAvatarColor ? 'active' : ''}" data-avatar-color="${color}" style="background:${color}" aria-label="Choose color ${color}"></button>`
    ).join('');
    row.querySelectorAll('[data-avatar-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedAvatarColor = btn.getAttribute('data-avatar-color');
        renderAvatarSwatches();
      });
    });
  }

  // ── Router ────────────────────────────────────────────────

  function parseRoute(pathname) {
    if (pathname === '/' || pathname === '') return { name: 'home' };
    if (pathname === '/write') return { name: 'write' };
    if (pathname === '/my-posts') return { name: 'mine' };
    if (pathname === '/login') return { name: 'login' };
    if (pathname === '/register') return { name: 'register' };
    const editMatch = pathname.match(/^\/edit\/(\d+)$/);
    if (editMatch) return { name: 'edit', id: Number(editMatch[1]) };
    const postMatch = pathname.match(/^\/post\/([^/]+)$/);
    if (postMatch) return { name: 'post', idOrSlug: decodeURIComponent(postMatch[1]) };
    return { name: 'notfound' };
  }

  async function navigate(path, { replace = false, skipGuard = false } = {}) {
    if (!skipGuard && state.editorDirty) {
      const ok = await confirmDialog({
        title: 'Discard unsaved changes?',
        message: 'You have unsaved changes in the editor. Leave this page without saving?',
        okText: 'Discard',
      });
      if (!ok) return;
      state.editorDirty = false;
    }

    if (replace) {
      history.replaceState({}, '', path);
    } else if (window.location.pathname + window.location.search !== path) {
      history.pushState({}, '', path);
    }

    document.getElementById('user-dropdown').classList.add('hidden');
    await renderRoute();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function renderRoute() {
    const route = parseRoute(window.location.pathname);
    state.route = route;
    updateHeader();

    if (route.name === 'login') {
      await renderHome();
      openAuthModal('login');
      return;
    }
    if (route.name === 'register') {
      await renderHome();
      openAuthModal('register');
      return;
    }
    if (route.name === 'home') {
      await renderHome();
      return;
    }
    if (route.name === 'post') {
      await renderPostDetail(route.idOrSlug);
      return;
    }
    if (route.name === 'write') {
      if (!state.user) {
        await renderHome();
        openAuthModal('login', () => navigate('/write', { skipGuard: true }));
        return;
      }
      renderEditor(null);
      return;
    }
    if (route.name === 'edit') {
      if (!state.user) {
        await renderHome();
        openAuthModal('login', () => navigate(`/edit/${route.id}`, { skipGuard: true }));
        return;
      }
      await renderEditRoute(route.id);
      return;
    }
    if (route.name === 'mine') {
      if (!state.user) {
        await renderHome();
        openAuthModal('login', () => navigate('/my-posts', { skipGuard: true }));
        return;
      }
      await renderMyPosts();
      return;
    }

    renderNotFound();
  }

  function renderLoading(message = 'Loading stories...') {
    mainEl.innerHTML = `
      <div class="container">
        <div class="loading-state">
          <div class="spinner"></div>
          <p>${escapeHtml(message)}</p>
        </div>
      </div>
    `;
  }

  function renderNotFound(msg = 'We could not find that page.') {
    document.title = 'Not found — Inkwell';
    mainEl.innerHTML = `
      <div class="container">
        <div class="empty-state">
          <h3>Nothing here</h3>
          <p>${escapeHtml(msg)}</p>
          <a href="/" class="btn btn-primary" data-link>Back to stories</a>
        </div>
      </div>
    `;
  }

  // ── Home Feed View ────────────────────────────────────────

  async function loadFeedData() {
    const params = new URLSearchParams();
    if (state.feed.q) params.set('q', state.feed.q);
    if (state.feed.tag) params.set('tag', state.feed.tag);
    if (state.feed.author) params.set('author', state.feed.author);
    params.set('sort', state.feed.sort);
    params.set('page', String(state.feed.page));
    params.set('limit', '9');

    const [postsRes, tagsRes] = await Promise.all([
      api(`/api/posts?${params.toString()}`),
      api('/api/tags'),
    ]);

    state.feed.posts = postsRes.posts || [];
    state.feed.pagination = postsRes.pagination || { page: 1, totalPages: 1, total: 0 };
    state.feed.tags = tagsRes.tags || [];
  }

  function renderPostCardHtml(post) {
    const firstTag = post.tags[0] || 'Essay';
    return `
      <article class="post-card">
        <a href="/post/${encodeURIComponent(post.slug)}" data-link class="post-card-cover cover-${escapeHtml(post.coverTheme)}">
          <span class="post-card-cover-tag">${escapeHtml(firstTag)}</span>
          <span class="post-card-cover-time">${post.readingMinutes} min read</span>
        </a>
        <div class="post-card-body">
          <h3><a href="/post/${encodeURIComponent(post.slug)}" data-link>${escapeHtml(post.title)}</a></h3>
          <p class="post-card-excerpt">${escapeHtml(post.excerpt)}</p>
          <div class="post-meta-row">
            <div class="author-mini">
              ${avatarHtml(post.author, 'xs')}
              <div class="author-mini-info">
                <button type="button" class="author-mini-name" style="border:none;background:none;padding:0;cursor:pointer;text-align:left;" data-filter-author="${escapeHtml(post.author.username)}">${escapeHtml(post.author.displayName)}</button>
                <span>${formatDate(post.createdAt)}</span>
              </div>
            </div>
            <div class="stat-pair" aria-label="Likes and comments">
              <span class="stat-item" title="Likes">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="${post.likedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" style="${post.likedByMe ? 'color:var(--accent)' : ''}">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                </svg>
                ${post.likesCount}
              </span>
              <span class="stat-item" title="Comments">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                </svg>
                ${post.commentsCount}
              </span>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function renderFeaturedHtml(post) {
    const quoteSnippet = post.tags.length > 0 ? post.tags.map((t) => `#${t}`).join('  ') : 'Featured Story';
    return `
      <article class="featured-card">
        <a href="/post/${encodeURIComponent(post.slug)}" data-link class="featured-visual cover-${escapeHtml(post.coverTheme)}">
          <span class="featured-badge">Latest Featured</span>
          <div class="featured-monogram">${escapeHtml(quoteSnippet)}</div>
        </a>
        <div class="featured-body">
          <div class="card-tags">
            ${post.tags
              .map(
                (t) =>
                  `<button type="button" class="mini-tag" style="border:none" data-filter-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`
              )
              .join('')}
          </div>
          <h2><a href="/post/${encodeURIComponent(post.slug)}" data-link>${escapeHtml(post.title)}</a></h2>
          <p class="featured-excerpt">${escapeHtml(post.excerpt)}</p>
          <div class="post-meta-row" style="padding-top:16px">
            <div class="author-mini">
              ${avatarHtml(post.author, 'sm')}
              <div class="author-mini-info">
                <button type="button" class="author-mini-name" style="border:none;background:none;padding:0;cursor:pointer;text-align:left;" data-filter-author="${escapeHtml(post.author.username)}">${escapeHtml(post.author.displayName)}</button>
                <span>${formatDate(post.createdAt)} &middot; ${post.readingMinutes} min read</span>
              </div>
            </div>
            <div class="stat-pair">
              <span class="stat-item">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="${post.likedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" style="${post.likedByMe ? 'color:var(--accent)' : ''}">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                </svg>
                ${post.likesCount}
              </span>
              <span class="stat-item">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                </svg>
                ${post.commentsCount}
              </span>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function renderFeedResults() {
    const container = document.getElementById('feed-results');
    if (!container) return;

    const { posts, pagination, q, tag, author, sort } = state.feed;
    const isFiltered = Boolean(q || tag || author);

    let html = '';

    if (author) {
      html += `
        <div class="active-filter-banner">
          <span>Showing stories by <strong>@${escapeHtml(author)}</strong></span>
          <button type="button" class="btn btn-ghost btn-sm" id="clear-author-filter">Clear filter</button>
        </div>
      `;
    }

    if (posts.length === 0) {
      html += `
        <div class="empty-state">
          <h3>No stories match your view</h3>
          <p>${isFiltered ? 'Try clearing your search or choosing another topic.' : 'Be the first to publish a story on Inkwell.'}</p>
          ${
            isFiltered
              ? '<button type="button" class="btn btn-secondary" id="reset-feed-filters">Reset filters</button>'
              : `<button type="button" class="btn btn-primary" id="empty-write-btn">Write a story</button>`
          }
        </div>
      `;
      container.innerHTML = html;
      container.querySelector('#reset-feed-filters')?.addEventListener('click', () => {
        state.feed.q = '';
        state.feed.tag = '';
        state.feed.author = '';
        state.feed.page = 1;
        renderHome();
      });
      container.querySelector('#clear-author-filter')?.addEventListener('click', () => {
        state.feed.author = '';
        state.feed.page = 1;
        refreshFeed();
      });
      container.querySelector('#empty-write-btn')?.addEventListener('click', () => {
        if (state.user) navigate('/write');
        else openAuthModal('register', () => navigate('/write'));
      });
      return;
    }

    let gridPosts = posts;
    if (!isFiltered && pagination.page === 1 && sort === 'newest' && posts.length >= 2) {
      html += renderFeaturedHtml(posts[0]);
      gridPosts = posts.slice(1);
    }

    html += `<div class="posts-grid">${gridPosts.map(renderPostCardHtml).join('')}</div>`;

    if (pagination.totalPages > 1) {
      html += `
        <div class="pagination">
          <button type="button" class="btn btn-secondary btn-sm" id="page-prev" ${pagination.page <= 1 ? 'disabled' : ''}>Previous</button>
          <span class="muted" style="font-size:0.88rem">Page ${pagination.page} of ${pagination.totalPages}</span>
          <button type="button" class="btn btn-secondary btn-sm" id="page-next" ${pagination.page >= pagination.totalPages ? 'disabled' : ''}>Next</button>
        </div>
      `;
    }

    container.innerHTML = html;

    container.querySelector('#clear-author-filter')?.addEventListener('click', () => {
      state.feed.author = '';
      state.feed.page = 1;
      refreshFeed();
    });
    container.querySelectorAll('[data-filter-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.feed.tag = btn.getAttribute('data-filter-tag');
        state.feed.page = 1;
        syncTagPills();
        refreshFeed();
      });
    });
    container.querySelectorAll('[data-filter-author]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.feed.author = btn.getAttribute('data-filter-author');
        state.feed.page = 1;
        refreshFeed();
      });
    });
    container.querySelector('#page-prev')?.addEventListener('click', () => {
      if (state.feed.page > 1) {
        state.feed.page -= 1;
        refreshFeed();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
    container.querySelector('#page-next')?.addEventListener('click', () => {
      if (state.feed.page < pagination.totalPages) {
        state.feed.page += 1;
        refreshFeed();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  function syncTagPills() {
    document.querySelectorAll('#tag-strip .tag-pill').forEach((pill) => {
      const val = pill.getAttribute('data-tag');
      pill.classList.toggle('active', val.toLowerCase() === state.feed.tag.toLowerCase());
    });
  }

  async function refreshFeed() {
    try {
      await loadFeedData();
      renderFeedResults();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function renderHome() {
    document.title = 'Inkwell — Stories & Conversations';
    renderLoading();
    try {
      await loadFeedData();
    } catch (err) {
      mainEl.innerHTML = `<div class="container"><div class="empty-state"><h3>Could not load stories</h3><p>${escapeHtml(err.message)}</p></div></div>`;
      return;
    }

    const totalCount = state.feed.tags.reduce((a, b) => a + b.count, 0);

    mainEl.innerHTML = `
      <div class="container">
        <section class="hero">
          <div>
            <div class="hero-eyebrow">Editorial Journal</div>
            <h1>Ideas worth reading.<br>Discussions worth joining.</h1>
            <p>A calm publishing space for essays, engineering notes, and thoughtful community conversations.</p>
          </div>
          <div>
            <button type="button" class="btn btn-primary" id="hero-cta">
              ${state.user ? 'Write a new story' : 'Start writing'}
            </button>
          </div>
        </section>

        <section class="toolbar" aria-label="Search and sort stories">
          <div class="search-box">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <input type="search" id="feed-search" placeholder="Search stories, topics, or authors..." value="${escapeHtml(state.feed.q)}">
            <button type="button" class="search-clear ${state.feed.q ? '' : 'hidden'}" id="feed-search-clear" aria-label="Clear search">&times;</button>
          </div>
          <select id="feed-sort" class="sort-select" aria-label="Sort stories">
            <option value="newest" ${state.feed.sort === 'newest' ? 'selected' : ''}>Newest first</option>
            <option value="popular" ${state.feed.sort === 'popular' ? 'selected' : ''}>Most liked</option>
            <option value="discussed" ${state.feed.sort === 'discussed' ? 'selected' : ''}>Most discussed</option>
            <option value="oldest" ${state.feed.sort === 'oldest' ? 'selected' : ''}>Oldest first</option>
          </select>
        </section>

        <div class="tag-strip" id="tag-strip" role="group" aria-label="Filter by topic">
          <button type="button" class="tag-pill ${!state.feed.tag ? 'active' : ''}" data-tag="">
            All topics
          </button>
          ${state.feed.tags
            .slice(0, 10)
            .map(
              (t) => `
              <button type="button" class="tag-pill ${state.feed.tag.toLowerCase() === t.name.toLowerCase() ? 'active' : ''}" data-tag="${escapeHtml(t.name)}">
                <span>${escapeHtml(t.name)}</span>
                <span class="tag-count">${t.count}</span>
              </button>
            `
            )
            .join('')}
        </div>

        <div id="feed-results" data-total-tags="${totalCount}"></div>
      </div>
    `;

    renderFeedResults();

    document.getElementById('hero-cta').addEventListener('click', () => {
      if (state.user) navigate('/write');
      else openAuthModal('register', () => navigate('/write'));
    });

    const searchInput = document.getElementById('feed-search');
    const clearBtn = document.getElementById('feed-search-clear');
    searchInput.addEventListener('input', () => {
      const val = searchInput.value.trim();
      clearBtn.classList.toggle('hidden', !val);
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.feed.q = val;
        state.feed.page = 1;
        refreshFeed();
      }, 240);
    });

    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearBtn.classList.add('hidden');
      state.feed.q = '';
      state.feed.page = 1;
      refreshFeed();
    });

    document.getElementById('feed-sort').addEventListener('change', (e) => {
      state.feed.sort = e.target.value;
      state.feed.page = 1;
      refreshFeed();
    });

    document.querySelectorAll('#tag-strip .tag-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        state.feed.tag = pill.getAttribute('data-tag');
        state.feed.page = 1;
        syncTagPills();
        refreshFeed();
      });
    });
  }

  // ── Post Detail & Threaded Comments View ──────────────────

  async function renderPostDetail(idOrSlug) {
    renderLoading('Opening story...');
    let post;
    let commentsData;
    try {
      const postRes = await api(`/api/posts/${encodeURIComponent(idOrSlug)}`);
      post = postRes.post;
      commentsData = await api(`/api/posts/${post.id}/comments`);
    } catch (err) {
      if (err.status === 404) {
        renderNotFound('This story may have been removed or is still a private draft.');
      } else {
        renderNotFound(err.message);
      }
      return;
    }

    document.title = `${post.title} — Inkwell`;
    const isOwner = Boolean(state.user && state.user.id === post.author.id);

    mainEl.innerHTML = `
      <div class="container">
        <article class="article-shell">
          <a href="/" class="back-link" data-link>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
            </svg>
            All stories
          </a>

          <header class="article-header">
            ${!post.published ? '<div class="draft-badge">Private Draft</div>' : ''}
            <div class="card-tags">
              ${post.tags
                .map(
                  (t) =>
                    `<button type="button" class="mini-tag" style="border:none" data-jump-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`
                )
                .join('')}
            </div>
            <h1 class="article-title">${escapeHtml(post.title)}</h1>
            <p class="article-excerpt">${escapeHtml(post.excerpt)}</p>

            <div class="article-byline">
              <div class="byline-author">
                ${avatarHtml(post.author, 'md')}
                <div>
                  <div class="byline-name">${escapeHtml(post.author.displayName)}</div>
                  <div class="byline-meta">
                    ${formatDate(post.createdAt)} &middot; ${post.readingMinutes} min read
                    ${post.updatedAt !== post.createdAt ? ' &middot; Updated' : ''}
                  </div>
                </div>
              </div>

              <div class="byline-actions">
                ${
                  isOwner
                    ? `
                  <a href="/edit/${post.id}" class="btn btn-secondary btn-sm" data-link>Edit</a>
                  <button type="button" class="btn btn-danger-ghost btn-sm" id="btn-delete-post">Delete</button>
                `
                    : ''
                }
              </div>
            </div>
          </header>

          <div class="article-banner cover-${escapeHtml(post.coverTheme)}">
            <div class="article-banner-caption">${escapeHtml(post.tags[0] ? `${post.tags[0]} · Inkwell Journal` : 'Inkwell Journal')}</div>
          </div>

          <div class="prose">${renderMarkdown(post.content)}</div>

          <div class="article-engagement">
            <div class="engagement-left">
              <button type="button" class="like-btn ${post.likedByMe ? 'liked' : ''}" id="btn-like-post">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="${post.likedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                </svg>
                <span id="like-count">${post.likesCount}</span>
                <span>${post.likedByMe ? 'Liked' : 'Like'}</span>
              </button>
              <a href="#comments" class="btn btn-ghost btn-sm">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                </svg>
                <span id="comment-count-inline">${commentsData.total}</span>
              </a>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-share-post">Copy link</button>
          </div>

          <div class="author-bio-card">
            ${avatarHtml(post.author, 'lg')}
            <div>
              <h4>Written by ${escapeHtml(post.author.displayName)} <span class="muted" style="font-weight:400">@${escapeHtml(post.author.username)}</span></h4>
              <p>${escapeHtml(post.author.bio || 'Contributor at Inkwell sharing essays and ideas.')}</p>
            </div>
          </div>

          <section class="comments-section" id="comments">
            <div class="comments-header">
              <h2>Comments <span class="muted" id="comments-heading-count">(${commentsData.total})</span></h2>
            </div>

            ${
              state.user
                ? `
              <form class="comment-composer" id="new-comment-form">
                <textarea id="new-comment-text" maxlength="2000" placeholder="Share a thoughtful reply or question..." required></textarea>
                <div class="composer-footer">
                  <span class="char-hint">Commenting as <strong>${escapeHtml(state.user.displayName)}</strong></span>
                  <button type="submit" class="btn btn-primary btn-sm" id="new-comment-submit">Post comment</button>
                </div>
              </form>
            `
                : `
              <div class="signin-prompt">
                <p>Join the conversation — sign in or create a free account to post a comment.</p>
                <button type="button" class="btn btn-primary btn-sm" id="comment-signin-btn">Sign in to comment</button>
              </div>
            `
            }

            <div class="comments-list" id="comments-list"></div>
          </section>
        </article>
      </div>
    `;

    // Wire tag jump links
    mainEl.querySelectorAll('[data-jump-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.feed.tag = btn.getAttribute('data-jump-tag');
        state.feed.page = 1;
        navigate('/');
      });
    });

    // Share link
    document.getElementById('btn-share-post').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        showToast('Story link copied to clipboard.', 'success');
      } catch {
        showToast('Could not copy automatically — copy from your address bar.', 'info');
      }
    });

    // Like toggle
    document.getElementById('btn-like-post').addEventListener('click', async () => {
      if (!state.user) {
        openAuthModal('login', () => renderPostDetail(post.slug));
        return;
      }
      try {
        const res = await api(`/api/posts/${post.id}/like`, { method: 'POST' });
        const btn = document.getElementById('btn-like-post');
        btn.classList.toggle('liked', res.liked);
        btn.querySelector('svg').setAttribute('fill', res.liked ? 'currentColor' : 'none');
        btn.querySelector('#like-count').textContent = res.likesCount;
        btn.lastElementChild.textContent = res.liked ? 'Liked' : 'Like';
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Delete post
    document.getElementById('btn-delete-post')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Delete this story?',
        message: 'This will permanently delete the story along with all of its comments and likes.',
        okText: 'Delete story',
      });
      if (!ok) return;
      try {
        await api(`/api/posts/${post.id}`, { method: 'DELETE' });
        showToast('Story deleted.', 'success');
        navigate('/');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Sign in to comment
    document.getElementById('comment-signin-btn')?.addEventListener('click', () => {
      openAuthModal('login', () => renderPostDetail(post.slug));
    });

    let commentsState = commentsData.comments || [];

    function updateCounts(total) {
      const h = document.getElementById('comments-heading-count');
      const inline = document.getElementById('comment-count-inline');
      if (h) h.textContent = `(${total})`;
      if (inline) inline.textContent = String(total);
    }

    function buildCommentTree(flat) {
      const byId = new Map();
      flat.forEach((c) => byId.set(c.id, { ...c, children: [] }));
      const roots = [];
      byId.forEach((node) => {
        if (node.parentId && byId.has(node.parentId)) {
          byId.get(node.parentId).children.push(node);
        } else {
          roots.push(node);
        }
      });
      return roots;
    }

    function renderCommentNode(node, depth = 0) {
      const replyLimitReached = depth >= 3;
      return `
        <div class="comment-node" data-comment-id="${node.id}">
          <div class="comment-card">
            <div class="comment-head">
              <div class="comment-author">
                ${avatarHtml(node.author, 'xs')}
                <span class="comment-author-name">${escapeHtml(node.author.displayName)}</span>
                ${node.isPostAuthor ? '<span class="author-badge">Author</span>' : ''}
                <span class="comment-time">${formatRelativeTime(node.createdAt)}${node.edited ? ' &middot; edited' : ''}</span>
              </div>
            </div>
            <p class="comment-body" id="comment-body-${node.id}">${escapeHtml(node.content)}</p>
            <div class="comment-actions">
              ${
                state.user && !replyLimitReached
                  ? `<button type="button" class="comment-action-btn" data-reply-btn="${node.id}">Reply</button>`
                  : ''
              }
              ${
                node.canEdit
                  ? `<button type="button" class="comment-action-btn" data-edit-comment="${node.id}">Edit</button>`
                  : ''
              }
              ${
                node.canDelete
                  ? `<button type="button" class="comment-action-btn danger" data-delete-comment="${node.id}">Delete</button>`
                  : ''
              }
            </div>
            <div id="comment-slot-${node.id}"></div>
          </div>
          ${
            node.children.length > 0
              ? `<div class="comment-replies">${node.children.map((ch) => renderCommentNode(ch, depth + 1)).join('')}</div>`
              : ''
          }
        </div>
      `;
    }

    function renderComments() {
      const list = document.getElementById('comments-list');
      updateCounts(commentsState.length);
      if (commentsState.length === 0) {
        list.innerHTML = `<p class="muted" style="text-align:center;padding:20px 0;">No comments yet. Start the conversation above.</p>`;
        return;
      }
      const tree = buildCommentTree(commentsState);
      list.innerHTML = tree.map((n) => renderCommentNode(n, 0)).join('');

      // Reply inline form
      list.querySelectorAll('[data-reply-btn]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const parentId = Number(btn.getAttribute('data-reply-btn'));
          const slot = document.getElementById(`comment-slot-${parentId}`);
          if (slot.innerHTML.trim()) {
            slot.innerHTML = '';
            return;
          }
          slot.innerHTML = `
            <form class="inline-comment-form" data-reply-form="${parentId}">
              <textarea maxlength="2000" placeholder="Write a reply..." required></textarea>
              <div class="composer-footer">
                <button type="button" class="btn btn-ghost btn-sm" data-cancel-slot="${parentId}">Cancel</button>
                <button type="submit" class="btn btn-primary btn-sm">Reply</button>
              </div>
            </form>
          `;
          slot.querySelector('textarea').focus();
          slot.querySelector(`[data-cancel-slot="${parentId}"]`).addEventListener('click', () => {
            slot.innerHTML = '';
          });
          slot.querySelector('form').addEventListener('submit', async (e) => {
            e.preventDefault();
            const text = e.target.querySelector('textarea').value.trim();
            if (!text) return;
            try {
              const res = await api(`/api/posts/${post.id}/comments`, {
                method: 'POST',
                body: { content: text, parentId },
              });
              commentsState.push(res.comment);
              renderComments();
              showToast('Reply posted.', 'success');
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        });
      });

      // Edit inline form
      list.querySelectorAll('[data-edit-comment]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cid = Number(btn.getAttribute('data-edit-comment'));
          const item = commentsState.find((c) => c.id === cid);
          if (!item) return;
          const slot = document.getElementById(`comment-slot-${cid}`);
          slot.innerHTML = `
            <form class="inline-comment-form">
              <textarea maxlength="2000" required>${escapeHtml(item.content)}</textarea>
              <div class="composer-footer">
                <button type="button" class="btn btn-ghost btn-sm" data-cancel-edit>Cancel</button>
                <button type="submit" class="btn btn-primary btn-sm">Save edit</button>
              </div>
            </form>
          `;
          const ta = slot.querySelector('textarea');
          ta.focus();
          slot.querySelector('[data-cancel-edit]').addEventListener('click', () => {
            slot.innerHTML = '';
          });
          slot.querySelector('form').addEventListener('submit', async (e) => {
            e.preventDefault();
            const text = ta.value.trim();
            if (!text) return;
            try {
              const res = await api(`/api/comments/${cid}`, {
                method: 'PUT',
                body: { content: text },
              });
              commentsState = commentsState.map((c) => (c.id === cid ? res.comment : c));
              renderComments();
              showToast('Comment updated.', 'success');
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        });
      });

      // Delete comment
      list.querySelectorAll('[data-delete-comment]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const cid = Number(btn.getAttribute('data-delete-comment'));
          const ok = await confirmDialog({
            title: 'Delete comment?',
            message: 'Deleting this comment will also remove any replies nested under it.',
            okText: 'Delete',
          });
          if (!ok) return;
          try {
            await api(`/api/comments/${cid}`, { method: 'DELETE' });
            // Reload comments so cascade-deleted replies stay in sync
            const refreshed = await api(`/api/posts/${post.id}/comments`);
            commentsState = refreshed.comments || [];
            renderComments();
            showToast('Comment removed.', 'success');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    }

    renderComments();

    document.getElementById('new-comment-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ta = document.getElementById('new-comment-text');
      const submitBtn = document.getElementById('new-comment-submit');
      const text = ta.value.trim();
      if (!text) return;
      submitBtn.disabled = true;
      try {
        const res = await api(`/api/posts/${post.id}/comments`, {
          method: 'POST',
          body: { content: text },
        });
        commentsState.push(res.comment);
        ta.value = '';
        renderComments();
        showToast('Comment posted.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  // ── Post Editor (/write & /edit/:id) ──────────────────────

  async function renderEditRoute(id) {
    renderLoading('Loading editor...');
    try {
      const res = await api(`/api/posts/${id}`);
      if (res.post.author.id !== state.user.id) {
        renderNotFound('You do not have permission to edit this story.');
        return;
      }
      renderEditor(res.post);
    } catch (err) {
      renderNotFound(err.message);
    }
  }

  function renderEditor(existingPost) {
    const isEdit = Boolean(existingPost);
    document.title = isEdit ? 'Edit Story — Inkwell' : 'Write a Story — Inkwell';

    let tags = existingPost ? [...existingPost.tags] : [];
    let coverTheme = existingPost ? existingPost.coverTheme : 'terracotta';
    let previewMode = false;
    state.editorDirty = false;

    mainEl.innerHTML = `
      <div class="container">
        <div class="editor-shell">
          <div class="editor-header">
            <div>
              <a href="${isEdit ? `/post/${encodeURIComponent(existingPost.slug)}` : '/'}" class="back-link" style="margin-bottom:6px" data-link>&larr; ${isEdit ? 'Back to story' : 'Back to feed'}</a>
              <h1>${isEdit ? 'Edit story' : 'Write a new story'}</h1>
            </div>
            <div class="editor-actions">
              <button type="button" class="btn btn-secondary" id="btn-save-draft">Save as draft</button>
              <button type="button" class="btn btn-primary" id="btn-publish">${isEdit && existingPost.published ? 'Update story' : 'Publish story'}</button>
            </div>
          </div>

          <div class="form-alert hidden" id="editor-error" role="alert"></div>

          <div class="editor-card">
            <input type="text" id="editor-title" class="editor-title-input" maxlength="140" placeholder="Story title..." value="${escapeHtml(existingPost?.title || '')}">
            <input type="text" id="editor-excerpt" class="editor-excerpt-input" maxlength="320" placeholder="Short summary or subtitle (optional — auto-generated if left blank)" value="${escapeHtml(existingPost?.excerpt || '')}">

            <div class="editor-meta-grid">
              <div class="field" style="margin-bottom:0">
                <label for="editor-tag-input">Topics <span class="muted">(press Enter to add, up to 6)</span></label>
                <div class="tags-input-wrap" id="editor-tags-wrap">
                  <input type="text" id="editor-tag-input" placeholder="e.g. Design, JavaScript">
                </div>
              </div>
              <div class="field" style="margin-bottom:0">
                <label>Cover style</label>
                <div class="cover-swatches" id="cover-swatches">
                  ${COVER_THEMES.map(
                    (c) =>
                      `<button type="button" class="cover-swatch cover-${c.id} ${c.id === coverTheme ? 'active' : ''}" data-cover="${c.id}" title="${c.label}" aria-label="${c.label}"></button>`
                  ).join('')}
                </div>
              </div>
            </div>

            <div class="editor-toolbar">
              <div class="md-tools" role="group" aria-label="Formatting">
                <button type="button" class="md-btn" data-md="h2" title="Heading">H2</button>
                <button type="button" class="md-btn" data-md="bold" title="Bold"><strong>B</strong></button>
                <button type="button" class="md-btn" data-md="italic" title="Italic"><em>I</em></button>
                <button type="button" class="md-btn" data-md="quote" title="Blockquote">&ldquo;Quote&rdquo;</button>
                <button type="button" class="md-btn" data-md="list" title="Bullet list">&bull; List</button>
                <button type="button" class="md-btn" data-md="code" title="Code block">{ } Code</button>
                <button type="button" class="md-btn" data-md="link" title="Link">Link</button>
              </div>
              <div class="editor-mode-tabs">
                <button type="button" class="mode-tab active" data-mode="write">Write</button>
                <button type="button" class="mode-tab" data-mode="preview">Preview</button>
              </div>
            </div>

            <textarea id="editor-content" class="editor-textarea" placeholder="Write your story using Markdown...&#10;&#10;## A quick example&#10;Share an idea, include **bold text**, *italics*, > quotes, or \`code\`.">${escapeHtml(existingPost?.content || '')}</textarea>
            <div id="editor-preview" class="editor-preview prose hidden"></div>

            <div class="editor-footer-hint">
              <span>Supports Markdown headings, lists, blockquotes, links &amp; code blocks</span>
              <span id="editor-word-count">0 words</span>
            </div>
          </div>
        </div>
      </div>
    `;

    const titleEl = document.getElementById('editor-title');
    const excerptEl = document.getElementById('editor-excerpt');
    const contentEl = document.getElementById('editor-content');
    const previewEl = document.getElementById('editor-preview');
    const tagInput = document.getElementById('editor-tag-input');
    const tagsWrap = document.getElementById('editor-tags-wrap');
    const errEl = document.getElementById('editor-error');

    function updateWordCount() {
      const words = contentEl.value.trim() ? contentEl.value.trim().split(/\s+/).length : 0;
      const mins = Math.max(1, Math.round(words / 220));
      document.getElementById('editor-word-count').textContent = `${words} words · ~${mins} min read`;
    }
    updateWordCount();

    function renderTags() {
      tagsWrap.querySelectorAll('.tag-chip').forEach((el) => el.remove());
      tags.forEach((tag, idx) => {
        const chip = document.createElement('span');
        chip.className = 'tag-chip';
        chip.innerHTML = `${escapeHtml(tag)} <button type="button" aria-label="Remove ${escapeHtml(tag)}">&times;</button>`;
        chip.querySelector('button').addEventListener('click', () => {
          tags.splice(idx, 1);
          state.editorDirty = true;
          renderTags();
        });
        tagsWrap.insertBefore(chip, tagInput);
      });
    }
    renderTags();

    function addTagFromInput() {
      const raw = tagInput.value.replace(/,/g, '').trim().replace(/^#/, '');
      if (!raw) return;
      if (tags.length >= 6) {
        showToast('You can add up to 6 topics.', 'info');
        tagInput.value = '';
        return;
      }
      if (!tags.some((t) => t.toLowerCase() === raw.toLowerCase())) {
        tags.push(raw.slice(0, 28));
        state.editorDirty = true;
        renderTags();
      }
      tagInput.value = '';
    }

    tagInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        addTagFromInput();
      } else if (e.key === 'Backspace' && !tagInput.value && tags.length > 0) {
        tags.pop();
        renderTags();
      }
    });
    tagInput.addEventListener('blur', addTagFromInput);

    [titleEl, excerptEl, contentEl].forEach((el) => {
      el.addEventListener('input', () => {
        state.editorDirty = true;
        if (el === contentEl) updateWordCount();
      });
    });

    document.querySelectorAll('[data-cover]').forEach((btn) => {
      btn.addEventListener('click', () => {
        coverTheme = btn.getAttribute('data-cover');
        state.editorDirty = true;
        document.querySelectorAll('[data-cover]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    // Mode tabs
    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        previewMode = btn.getAttribute('data-mode') === 'preview';
        document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        contentEl.classList.toggle('hidden', previewMode);
        previewEl.classList.toggle('hidden', !previewMode);
        if (previewMode) {
          previewEl.innerHTML = contentEl.value.trim()
            ? renderMarkdown(contentEl.value)
            : '<p class="muted">Nothing to preview yet. Switch back to Write to compose your story.</p>';
        }
      });
    });

    // Markdown toolbar helper
    function insertMarkdown(kind) {
      if (previewMode) return;
      const start = contentEl.selectionStart;
      const end = contentEl.selectionEnd;
      const selected = contentEl.value.slice(start, end);
      let replacement = '';
      if (kind === 'bold') replacement = `**${selected || 'bold text'}**`;
      else if (kind === 'italic') replacement = `*${selected || 'italic text'}*`;
      else if (kind === 'h2') replacement = `\n## ${selected || 'Section Heading'}\n`;
      else if (kind === 'quote') replacement = `\n> ${selected || 'A memorable quote'}\n`;
      else if (kind === 'list') replacement = `\n- ${selected || 'List item'}\n- Another item\n`;
      else if (kind === 'code') replacement = `\n\`\`\`js\n${selected || 'console.log("Hello Inkwell");'}\n\`\`\`\n`;
      else if (kind === 'link') replacement = `[${selected || 'link text'}](https://example.com)`;

      contentEl.setRangeText(replacement, start, end, 'end');
      contentEl.focus();
      state.editorDirty = true;
      updateWordCount();
    }

    document.querySelectorAll('[data-md]').forEach((btn) => {
      btn.addEventListener('click', () => insertMarkdown(btn.getAttribute('data-md')));
    });

    async function savePost(published) {
      addTagFromInput();
      errEl.classList.add('hidden');

      const title = titleEl.value.trim();
      const excerpt = excerptEl.value.trim();
      const content = contentEl.value.trim();

      if (title.length < 3) {
        errEl.textContent = 'Please add a title of at least 3 characters.';
        errEl.classList.remove('hidden');
        titleEl.focus();
        return;
      }
      if (content.length < 10) {
        errEl.textContent = 'Please write at least 10 characters for your story content.';
        errEl.classList.remove('hidden');
        contentEl.focus();
        return;
      }

      const publishBtn = document.getElementById('btn-publish');
      const draftBtn = document.getElementById('btn-save-draft');
      publishBtn.disabled = true;
      draftBtn.disabled = true;

      try {
        const payload = { title, excerpt, content, tags, coverTheme, published };
        const res = isEdit
          ? await api(`/api/posts/${existingPost.id}`, { method: 'PUT', body: payload })
          : await api('/api/posts', { method: 'POST', body: payload });

        state.editorDirty = false;
        showToast(
          published ? (isEdit ? 'Story updated.' : 'Story published!') : 'Saved to your drafts.',
          'success'
        );
        navigate(`/post/${encodeURIComponent(res.post.slug)}`, { skipGuard: true });
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        publishBtn.disabled = false;
        draftBtn.disabled = false;
      }
    }

    document.getElementById('btn-publish').addEventListener('click', () => savePost(true));
    document.getElementById('btn-save-draft').addEventListener('click', () => savePost(false));
  }

  // ── My Stories Dashboard ──────────────────────────────────

  async function renderMyPosts() {
    document.title = 'My Stories — Inkwell';
    renderLoading('Loading your stories...');
    let data;
    try {
      data = await api('/api/posts/mine');
    } catch (err) {
      showToast(err.message, 'error');
      navigate('/');
      return;
    }

    const { posts, stats } = data;

    function drawList() {
      const listEl = document.getElementById('mine-list');
      const filtered =
        state.mineFilter === 'published'
          ? posts.filter((p) => p.published)
          : state.mineFilter === 'drafts'
          ? posts.filter((p) => !p.published)
          : posts;

      if (filtered.length === 0) {
        listEl.innerHTML = `
          <div class="empty-state">
            <h3>${posts.length === 0 ? 'You have not written a story yet' : 'No stories in this tab'}</h3>
            <p>${posts.length === 0 ? 'Draft your first post and share it with the community.' : 'Try switching to another filter above.'}</p>
            <a href="/write" class="btn btn-primary" data-link>Write a story</a>
          </div>
        `;
        return;
      }

      listEl.innerHTML = filtered
        .map(
          (p) => `
          <div class="mine-row" data-mine-id="${p.id}">
            <div class="mine-info">
              <div class="mine-title-row">
                <a href="/post/${encodeURIComponent(p.slug)}" class="mine-title" data-link>${escapeHtml(p.title)}</a>
                <span class="status-pill ${p.published ? 'status-published' : 'status-draft'}">${p.published ? 'Published' : 'Draft'}</span>
              </div>
              <div class="mine-meta">
                <span>Updated ${formatDate(p.updatedAt)}</span>
                <span>${p.readingMinutes} min read</span>
                <span>${p.likesCount} likes</span>
                <span>${p.commentsCount} comments</span>
              </div>
            </div>
            <div class="mine-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-toggle-pub="${p.id}" data-next-pub="${!p.published}">
                ${p.published ? 'Unpublish' : 'Publish'}
              </button>
              <a href="/edit/${p.id}" class="btn btn-secondary btn-sm" data-link>Edit</a>
              <button type="button" class="btn btn-danger-ghost btn-sm" data-mine-delete="${p.id}">Delete</button>
            </div>
          </div>
        `
        )
        .join('');

      listEl.querySelectorAll('[data-toggle-pub]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = Number(btn.getAttribute('data-toggle-pub'));
          const nextPub = btn.getAttribute('data-next-pub') === 'true';
          try {
            await api(`/api/posts/${id}`, { method: 'PUT', body: { published: nextPub } });
            showToast(nextPub ? 'Story published!' : 'Moved to drafts.', 'success');
            renderMyPosts();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      listEl.querySelectorAll('[data-mine-delete]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = Number(btn.getAttribute('data-mine-delete'));
          const ok = await confirmDialog({
            title: 'Delete this story?',
            message: 'This will permanently delete the story and all its comments.',
            okText: 'Delete',
          });
          if (!ok) return;
          try {
            await api(`/api/posts/${id}`, { method: 'DELETE' });
            showToast('Story deleted.', 'success');
            renderMyPosts();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    }

    mainEl.innerHTML = `
      <div class="container">
        <div class="editor-header">
          <div>
            <h1 style="font-family:var(--font-serif);font-size:2.3rem;margin:0 0 4px">My Stories</h1>
            <p class="muted" style="margin:0">Manage your published essays, drafts, and reader engagement.</p>
          </div>
          <a href="/write" class="btn btn-primary" data-link>Write a story</a>
        </div>

        <div class="dashboard-stats">
          <div class="stat-card"><div class="stat-label">Published</div><div class="stat-value">${stats.published}</div></div>
          <div class="stat-card"><div class="stat-label">Drafts</div><div class="stat-value">${stats.drafts}</div></div>
          <div class="stat-card"><div class="stat-label">Total Likes</div><div class="stat-value">${stats.likes}</div></div>
          <div class="stat-card"><div class="stat-label">Comments</div><div class="stat-value">${stats.comments}</div></div>
        </div>

        <div class="tab-bar filter-tabs">
          <button type="button" class="tab-btn ${state.mineFilter === 'all' ? 'active' : ''}" data-mine-tab="all">All (${stats.total})</button>
          <button type="button" class="tab-btn ${state.mineFilter === 'published' ? 'active' : ''}" data-mine-tab="published">Published (${stats.published})</button>
          <button type="button" class="tab-btn ${state.mineFilter === 'drafts' ? 'active' : ''}" data-mine-tab="drafts">Drafts (${stats.drafts})</button>
        </div>

        <div class="mine-list" id="mine-list"></div>
      </div>
    `;

    drawList();

    mainEl.querySelectorAll('[data-mine-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mineFilter = btn.getAttribute('data-mine-tab');
        mainEl.querySelectorAll('[data-mine-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        drawList();
      });
    });
  }

  // ── Global Event Bindings ─────────────────────────────────

  function bindEvents() {
    // Intercept internal SPA links
    document.addEventListener('click', (e) => {
      const anchor = e.target.closest('a[data-link]');
      if (!anchor) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || anchor.target === '_blank') return;
      const href = anchor.getAttribute('href');
      if (!href || !href.startsWith('/')) return;
      e.preventDefault();
      navigate(href);
    });

    window.addEventListener('popstate', () => {
      state.editorDirty = false;
      renderRoute();
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.editorDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    // Theme toggle
    document.getElementById('theme-toggle').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      setTheme(current === 'dark' ? 'light' : 'dark');
    });

    // Header buttons
    document.getElementById('btn-open-login').addEventListener('click', () => openAuthModal('login'));
    document.getElementById('btn-open-register').addEventListener('click', () => openAuthModal('register'));
    document.getElementById('btn-open-profile').addEventListener('click', openProfileModal);

    // User dropdown toggle
    const menuBtn = document.getElementById('user-menu-btn');
    const dropdown = document.getElementById('user-dropdown');
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = dropdown.classList.contains('hidden');
      dropdown.classList.toggle('hidden', !willOpen);
      menuBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.user-menu-wrap')) {
        dropdown.classList.add('hidden');
        menuBtn.setAttribute('aria-expanded', 'false');
      }
    });

    // Logout
    document.getElementById('btn-logout').addEventListener('click', async () => {
      try {
        await api('/api/auth/logout', { method: 'POST' });
      } catch {
        // continue clearing client state
      }
      state.user = null;
      state.editorDirty = false;
      updateHeader();
      showToast('You have been signed out.');
      navigate('/', { skipGuard: true });
    });

    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => closeModal(m.id));
      }
    });

    // Confirm modal actions
    document.getElementById('confirm-cancel').addEventListener('click', () => closeModal('confirm-modal'));
    document.getElementById('confirm-ok').addEventListener('click', () => {
      const fn = confirmResolver;
      confirmResolver = null;
      document.getElementById('confirm-modal').classList.add('hidden');
      if (fn) fn(true);
    });

    // Auth tabs
    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchAuthTab(btn.getAttribute('data-auth-tab')));
    });

    // Password show/hide
    document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.getAttribute('data-toggle-pw'));
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
      });
    });

    // Fill demo credentials
    document.getElementById('btn-fill-demo').addEventListener('click', () => {
      document.getElementById('login-identifier').value = 'elena@inkwell.dev';
      document.getElementById('login-password').value = 'Password123!';
    });

    // Login form
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('auth-error');
      const submitBtn = document.getElementById('login-submit');
      errEl.classList.add('hidden');
      submitBtn.disabled = true;

      try {
        const identifier = document.getElementById('login-identifier').value.trim();
        const password = document.getElementById('login-password').value;
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: { identifier, password },
        });
        state.user = res.user;
        updateHeader();
        const cb = afterAuthCallback;
        afterAuthCallback = null;
        closeModal('auth-modal');
        e.target.reset();
        showToast(`Welcome back, ${res.user.displayName}!`, 'success');
        if (cb) cb();
        else renderRoute();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    });

    // Register form
    document.getElementById('register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('auth-error');
      const submitBtn = document.getElementById('register-submit');
      errEl.classList.add('hidden');
      submitBtn.disabled = true;

      try {
        const displayName = document.getElementById('reg-display-name').value.trim();
        const username = document.getElementById('reg-username').value.trim();
        const email = document.getElementById('reg-email').value.trim();
        const password = document.getElementById('reg-password').value;
        const res = await api('/api/auth/register', {
          method: 'POST',
          body: { displayName, username, email, password },
        });
        state.user = res.user;
        updateHeader();
        const cb = afterAuthCallback;
        afterAuthCallback = null;
        closeModal('auth-modal');
        e.target.reset();
        showToast(`Welcome to Inkwell, ${res.user.displayName}!`, 'success');
        if (cb) cb();
        else renderRoute();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    });

    // Profile form
    document.getElementById('profile-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('profile-error');
      const submitBtn = document.getElementById('profile-submit');
      errEl.classList.add('hidden');
      submitBtn.disabled = true;

      try {
        const displayName = document.getElementById('profile-display-name').value.trim();
        const bio = document.getElementById('profile-bio').value.trim();
        const res = await api('/api/auth/profile', {
          method: 'PUT',
          body: { displayName, bio, avatarColor: state.selectedAvatarColor },
        });
        state.user = res.user;
        updateHeader();
        closeModal('profile-modal');
        showToast('Profile updated.', 'success');
        renderRoute();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  // ── Bootstrap ─────────────────────────────────────────────

  async function init() {
    initTheme();
    bindEvents();
    try {
      const res = await api('/api/auth/me');
      state.user = res.user;
    } catch {
      state.user = null;
    } finally {
      state.authLoaded = true;
    }
    updateHeader();
    await renderRoute();
  }

  init();
})();
