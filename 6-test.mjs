import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handler } from './netlify/functions/api.mjs';

/** Minimal in-memory stand-in for Netlify Blobs (same contract the code uses). */
function memoryStore() {
  const data = new Map();
  let version = 0;
  return {
    async get(key, opts = {}) {
      const row = data.get(key);
      if (!row) return null;
      return opts.type === 'json' ? JSON.parse(row.body) : row.body;
    },
    async getWithMetadata(key, opts = {}) {
      const row = data.get(key);
      if (!row) return null;
      return { data: opts.type === 'json' ? JSON.parse(row.body) : row.body, etag: row.etag };
    },
    async setJSON(key, value, opts = {}) {
      const row = data.get(key);
      if (opts.onlyIfNew && row) return { modified: false };
      if (opts.onlyIfMatch && (!row || row.etag !== opts.onlyIfMatch)) return { modified: false };
      const etag = 'etag-' + ++version;
      data.set(key, { body: JSON.stringify(value), etag });
      return { modified: true, etag };
    },
    async delete(key) {
      data.delete(key);
    },
  };
}

const ORIGIN = 'https://mahami.test';

function post(action, body, cookie) {
  return new Request(`${ORIGIN}/api?action=${action}`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body || {}),
  });
}

function get(action, cookie) {
  return new Request(`${ORIGIN}/api?action=${action}`, {
    headers: cookie ? { cookie } : {},
  });
}

function sessionCookie(res) {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

test('register, add, toggle, edit, delete and isolation between accounts', async () => {
  const store = memoryStore();
  const api = handler(async () => store);

  let res = await api(post('register', { username: 'mahmoud', password: 'strong-pass-1' }), { ip: '1.1.1.1' });
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.equal(data.user.username, 'mahmoud');
  assert.deepEqual(data.tasks, []);
  const cookieA = sessionCookie(res);
  assert.match(cookieA, /^__Host-mahami=[a-f0-9]{64}$/);

  res = await api(post('task', { op: 'add', title: 'أجدد الاشتراك', priority: 'high' }, cookieA));
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.tasks.length, 1);
  const taskId = data.tasks[0].id;
  assert.equal(data.tasks[0].priority, 'high');

  res = await api(post('task', { op: 'toggle', id: taskId, done: true }, cookieA));
  data = await res.json();
  assert.equal(data.tasks[0].done, true);

  res = await api(post('task', { op: 'edit', id: taskId, title: 'أجدد الاشتراك السنوي' }, cookieA));
  data = await res.json();
  assert.equal(data.tasks[0].title, 'أجدد الاشتراك السنوي');

  res = await api(get('me', cookieA));
  data = await res.json();
  assert.equal(data.tasks.length, 1);

  // second account sees its own (empty) list
  res = await api(post('register', { username: 'sara', password: 'another-pass-9' }), { ip: '2.2.2.2' });
  const cookieB = sessionCookie(res);
  res = await api(get('me', cookieB));
  data = await res.json();
  assert.deepEqual(data.tasks, []);

  res = await api(post('task', { op: 'delete', id: taskId }, cookieA));
  data = await res.json();
  assert.deepEqual(data.tasks, []);
});

test('guards: no session, wrong password, duplicate name, foreign origin', async () => {
  const store = memoryStore();
  const api = handler(async () => store);

  let res = await api(get('me'));
  assert.equal(res.status, 401);

  res = await api(post('register', { username: 'omar', password: 'short' }), { ip: '3.3.3.3' });
  assert.equal(res.status, 400);

  res = await api(post('register', { username: 'omar', password: 'long-enough-1' }), { ip: '3.3.3.3' });
  assert.equal(res.status, 200);

  res = await api(post('register', { username: 'omar', password: 'long-enough-1' }), { ip: '3.3.3.3' });
  assert.equal(res.status, 409);

  res = await api(post('login', { username: 'omar', password: 'wrong-password' }), { ip: '3.3.3.3' });
  assert.equal(res.status, 401);

  res = await api(
    new Request(`${ORIGIN}/api?action=login`, {
      method: 'POST',
      headers: { origin: 'https://evil.test', 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'omar', password: 'long-enough-1' }),
    })
  );
  assert.equal(res.status, 403);

  res = await api(post('login', { username: 'omar', password: 'long-enough-1' }), { ip: '3.3.3.3' });
  assert.equal(res.status, 200);
  const cookie = sessionCookie(res);

  res = await api(post('logout', {}, cookie));
  assert.equal(res.status, 200);
  res = await api(get('me', cookie));
  assert.equal(res.status, 401);
});
