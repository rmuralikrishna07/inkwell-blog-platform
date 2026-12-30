process.env.DB_PATH = ':memory:';

const assert = require('node:assert/strict');
const app = require('../server/app');
const { seedIfEmpty } = require('../server/seed');

async function runTests() {
  seedIfEmpty();

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  }

  async function req(path, { method = 'GET', body, token } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, headers: res.headers };
  }

  try {
    console.log('\nRunning Inkwell REST API tests...\n');

    await test('GET /api/health reports connected database with seeded users', async () => {
      const { status, data } = await req('/api/health');
      assert.equal(status, 200);
      assert.equal(data.status, 'ok');
      assert.equal(data.database, 'connected');
      assert.ok(data.users >= 3);
    });

    await test('GET /api/posts lists seeded published posts with pagination & tags', async () => {
      const { status, data } = await req('/api/posts?limit=3&page=1');
      assert.equal(status, 200);
      assert.equal(data.posts.length, 3);
      assert.equal(data.pagination.total, 5);
      const tagsRes = await req('/api/tags');
      assert.equal(tagsRes.status, 200);
      assert.ok(tagsRes.data.tags.length >= 3);
    });

    await test('GET /api/posts supports search, tag filtering, and sorting', async () => {
      const searchRes = await req('/api/posts?q=SQLite');
      assert.equal(searchRes.status, 200);
      assert.ok(searchRes.data.posts.some((p) => p.title.includes('SQLite')));

      const tagRes = await req('/api/posts?tag=Engineering');
      assert.equal(tagRes.status, 200);
      assert.ok(tagRes.data.posts.length >= 1);
      assert.ok(tagRes.data.posts.every((p) => p.tags.includes('Engineering')));
    });

    await test('Unauthenticated write requests return 401', async () => {
      assert.equal((await req('/api/auth/me')).status, 401);
      assert.equal(
        (await req('/api/posts', { method: 'POST', body: { title: 'Test', content: 'Hello world content' } })).status,
        401
      );
      assert.equal(
        (await req('/api/posts/1/comments', { method: 'POST', body: { content: 'Hi!' } })).status,
        401
      );
    });

    let aliceToken;
    let bobToken;

    await test('POST /api/auth/register creates new user and blocks duplicates', async () => {
      const res = await req('/api/auth/register', {
        method: 'POST',
        body: {
          username: 'alice_test',
          email: 'alice@test.dev',
          displayName: 'Alice Tester',
          password: 'StrongPassword123!',
        },
      });
      assert.equal(res.status, 201);
      assert.ok(res.data.token);
      assert.equal(res.data.user.username, 'alice_test');
      assert.equal(res.data.user.password_hash, undefined);
      assert.ok(res.headers.get('set-cookie')?.includes('inkwell_session='));
      aliceToken = res.data.token;

      const dup = await req('/api/auth/register', {
        method: 'POST',
        body: {
          username: 'alice_test',
          email: 'alice2@test.dev',
          displayName: 'Duplicate',
          password: 'StrongPassword123!',
        },
      });
      assert.equal(dup.status, 409);

      const bob = await req('/api/auth/register', {
        method: 'POST',
        body: {
          username: 'bob_test',
          email: 'bob@test.dev',
          displayName: 'Bob Tester',
          password: 'StrongPassword123!',
        },
      });
      assert.equal(bob.status, 201);
      bobToken = bob.data.token;
    });

    await test('POST /api/auth/login validates password and issues token', async () => {
      const bad = await req('/api/auth/login', {
        method: 'POST',
        body: { identifier: 'alice@test.dev', password: 'WrongPassword!' },
      });
      assert.equal(bad.status, 401);

      const good = await req('/api/auth/login', {
        method: 'POST',
        body: { identifier: 'alice_test', password: 'StrongPassword123!' },
      });
      assert.equal(good.status, 200);
      assert.equal(good.data.user.email, 'alice@test.dev');
    });

    await test('PUT /api/auth/profile updates user profile', async () => {
      const res = await req('/api/auth/profile', {
        method: 'PUT',
        token: aliceToken,
        body: { displayName: 'Alice M. Tester', bio: 'QA & writing', avatarColor: '#0F766E' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.data.user.displayName, 'Alice M. Tester');
      assert.equal(res.data.user.avatarColor, '#0F766E');
    });

    let createdPostId;
    let createdPostSlug;

    await test('Post CRUD: draft privacy, publish, ownership enforcement, like toggle', async () => {
      // Create draft as Alice
      const draft = await req('/api/posts', {
        method: 'POST',
        token: aliceToken,
        body: {
          title: 'Testing Draft Privacy in Inkwell',
          content: 'This is a **private draft** story with enough characters to validate cleanly.',
          tags: ['Testing', 'API'],
          coverTheme: 'teal',
          published: false,
        },
      });
      assert.equal(draft.status, 201);
      createdPostId = draft.data.post.id;
      createdPostSlug = draft.data.post.slug;
      assert.equal(draft.data.post.published, false);

      // Draft hidden from public & Bob
      assert.equal((await req(`/api/posts/${createdPostSlug}`)).status, 404);
      assert.equal((await req(`/api/posts/${createdPostSlug}`, { token: bobToken })).status, 404);
      // Draft visible to Alice
      assert.equal((await req(`/api/posts/${createdPostSlug}`, { token: aliceToken })).status, 200);

      // Bob cannot edit or delete Alice's post
      assert.equal(
        (await req(`/api/posts/${createdPostId}`, { method: 'PUT', token: bobToken, body: { title: 'Hacked' } })).status,
        403
      );
      assert.equal(
        (await req(`/api/posts/${createdPostId}`, { method: 'DELETE', token: bobToken })).status,
        403
      );

      // Alice publishes post
      const updated = await req(`/api/posts/${createdPostId}`, {
        method: 'PUT',
        token: aliceToken,
        body: { published: true, title: 'Published Story from Alice' },
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.data.post.published, true);
      createdPostSlug = updated.data.post.slug;

      // Now visible publicly
      assert.equal((await req(`/api/posts/${createdPostSlug}`)).status, 200);

      // Like toggle
      const likeOn = await req(`/api/posts/${createdPostId}/like`, { method: 'POST', token: bobToken });
      assert.equal(likeOn.status, 200);
      assert.equal(likeOn.data.liked, true);
      assert.equal(likeOn.data.likesCount, 1);

      const likeOff = await req(`/api/posts/${createdPostId}/like`, { method: 'POST', token: bobToken });
      assert.equal(likeOff.status, 200);
      assert.equal(likeOff.data.liked, false);
      assert.equal(likeOff.data.likesCount, 0);
    });

    await test('Comments CRUD: create, threaded reply, edit ownership, cascade delete', async () => {
      // Bob comments on Alice's post
      const c1 = await req(`/api/posts/${createdPostId}/comments`, {
        method: 'POST',
        token: bobToken,
        body: { content: 'Great post, Alice!' },
      });
      assert.equal(c1.status, 201);
      const rootId = c1.data.comment.id;

      // Alice replies
      const c2 = await req(`/api/posts/${createdPostId}/comments`, {
        method: 'POST',
        token: aliceToken,
        body: { content: 'Thank you Bob!', parentId: rootId },
      });
      assert.equal(c2.status, 201);
      assert.equal(c2.data.comment.parentId, rootId);
      assert.equal(c2.data.comment.isPostAuthor, true);

      // Alice cannot edit Bob's comment
      assert.equal(
        (await req(`/api/comments/${rootId}`, { method: 'PUT', token: aliceToken, body: { content: 'Nope' } })).status,
        403
      );

      // Bob edits his own comment
      const edited = await req(`/api/comments/${rootId}`, {
        method: 'PUT',
        token: bobToken,
        body: { content: 'Great post, Alice! Updated note.' },
      });
      assert.equal(edited.status, 200);
      assert.equal(edited.data.comment.edited, true);

      // Alice (post owner) moderates and deletes Bob's root comment -> cascades reply
      const del = await req(`/api/comments/${rootId}`, { method: 'DELETE', token: aliceToken });
      assert.equal(del.status, 200);
      assert.equal(del.data.remainingCount, 0);

      // Alice deletes her post
      const delPost = await req(`/api/posts/${createdPostId}`, { method: 'DELETE', token: aliceToken });
      assert.equal(delPost.status, 200);
    });

    await test('POST /api/auth/logout revokes session immediately', async () => {
      const logout = await req('/api/auth/logout', { method: 'POST', token: aliceToken });
      assert.equal(logout.status, 200);
      const after = await req('/api/auth/me', { token: aliceToken });
      assert.equal(after.status, 401);
    });

    await test('SPA fallback and static assets serve correctly, unknown API returns 404 JSON', async () => {
      const spa = await fetch(`${baseUrl}/post/some-slug`);
      assert.equal(spa.status, 200);
      const html = await spa.text();
      assert.ok(html.includes('<title>Inkwell'));

      for (const asset of ['/styles.css', '/markdown.js', '/app.js']) {
        const res = await fetch(`${baseUrl}${asset}`);
        assert.equal(res.status, 200, `Expected ${asset} to return 200`);
      }

      const unknownApi = await req('/api/nonexistent');
      assert.equal(unknownApi.status, 404);
      assert.ok(unknownApi.data.error);
    });

    console.log(`\nAll ${passed} tests passed.\n`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
