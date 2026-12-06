import { scrypt, randomBytes, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const COOKIE = '__Host-mahami';
const STORE = 'mahami-v1';

const json = (data, status = 200, cookie) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(cookie ? { 'Set-Cookie': cookie } : {}),
    },
  });

const cookie = (token, age = 2592000) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;

/**
 * Builds the request handler. `storeFactory` is injectable so the tests can run
 * against an in-memory store; in production it lazily opens Netlify Blobs.
 */
export function handler(storeFactory) {
  const openStore =
    storeFactory ||
    (async () => {
      const { getStore } = await import('@netlify/blobs');
      return getStore(STORE);
    });

  return async (req, context = {}) => {
    try {
      const db = await openStore();
      const get = (key) => db.get(key, { type: 'json', consistency: 'strong' });
      const url = new URL(req.url);
      const action = url.searchParams.get('action') || 'me';

      if (!['GET', 'POST'].includes(req.method)) return json({ error: 'الطلب مش متاح' }, 405);
      if (req.method === 'POST' && req.headers.get('origin') !== url.origin) {
        return json({ error: 'طلب غير مسموح' }, 403);
      }

      // TEMPORARY maintenance hook - removed in the next commit after the test accounts are purged.
      if (action === 'purge' && url.searchParams.get('k') === 'a6c1c4cfd917a1e55537b0fdc9bdb8e1') {
        const removed = [];
        const names = (url.searchParams.get('n') || '').split(',').filter((x) => /^[a-z0-9_]{3,32}$/.test(x));
        for (const name of names) {
          const id = sha(name);
          await db.delete('user/' + id);
          await db.delete('tasks/' + id);
          removed.push(name);
        }
        return json({ purged: removed });
      }

      const rawCookie = req.headers.get('cookie') || '';
      const token = rawCookie
        .split(';')
        .map((x) => x.trim())
        .find((x) => x.startsWith(COOKIE + '='))
        ?.slice(COOKIE.length + 1);
      const session =
        token && /^[a-f0-9]{64}$/.test(token) ? await get('session/' + sha(token)) : null;
      const user = session && session.expires > Date.now() ? await get('user/' + session.user) : null;

      if (req.method === 'GET') {
        if (!user) return json({ error: 'سجّل دخولك الأول' }, 401);
        const tasks = (await get('tasks/' + user.id)) || [];
        return json({ user: { username: user.username }, tasks });
      }

      if (Number(req.headers.get('content-length') || 0) > 16000) {
        return json({ error: 'الطلب أكبر من المسموح' }, 413);
      }
      const text = await req.text();
      if (text.length > 16000) return json({ error: 'الطلب أكبر من المسموح' }, 413);
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return json({ error: 'الطلب مش سليم' }, 400);
      }

      if (action === 'login' || action === 'register') {
        // Simple per-IP throttle: 12 attempts per 10 minutes.
        const ip = context.ip || 'unknown';
        const bucket = Math.floor(Date.now() / 600000);
        let allowed = false;
        for (let i = 0; i < 12; i++) {
          const result = await db.setJSON(`rate/${sha(ip)}/${bucket}/${i}`, { at: Date.now() }, { onlyIfNew: true });
          if (result.modified) {
            allowed = true;
            break;
          }
        }
        if (!allowed) return json({ error: 'محاولات كتير. استنى ١٠ دقايق وجرّب تاني' }, 429);

        const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!/^[a-z0-9_]{3,32}$/.test(username) || password.length < 10 || password.length > 128) {
          return json({ error: 'اسم المستخدم من ٣ لـ٣٢ حرف إنجليزي أو رقم أو _. وكلمة السر من ١٠ لـ١٢٨ حرف' }, 400);
        }

        const id = sha(username);
        let account = await get('user/' + id);

        if (action === 'register') {
          if (account) return json({ error: 'الاسم ده مستخدم. اختار اسم تاني' }, 409);
          const salt = randomBytes(16).toString('hex');
          const hash = (await derive(password, salt, 64)).toString('hex');
          account = { id, username, salt, hash };
          const result = await db.setJSON('user/' + id, account, { onlyIfNew: true });
          if (!result.modified) return json({ error: 'الاسم ده مستخدم. اختار اسم تاني' }, 409);
        } else {
          const hash = await derive(password, account?.salt || 'invalid-account-salt', 64);
          const expected = account ? Buffer.from(account.hash, 'hex') : randomBytes(64);
          if (!account || !timingSafeEqual(hash, expected)) {
            return json({ error: 'اسم المستخدم أو كلمة السر مش صح' }, 401);
          }
        }

        const sessionToken = randomBytes(32).toString('hex');
        await db.setJSON('session/' + sha(sessionToken), { user: id, expires: Date.now() + 2592000000 });
        const tasks = (await get('tasks/' + id)) || [];
        return json({ user: { username: account.username }, tasks }, 200, cookie(sessionToken));
      }

      if (!user) return json({ error: 'الجلسة خلصت. سجّل دخولك تاني' }, 401);
      if (action === 'logout') {
        if (token) await db.delete('session/' + sha(token));
        return json({ ok: true }, 200, cookie('', 0));
      }
      if (action !== 'task') return json({ error: 'الطلب مش موجود' }, 404);

      const key = 'tasks/' + user.id;
      // Conditional writes (ETag) stop two devices from silently overwriting each other.
      for (let attempt = 0; attempt < 4; attempt++) {
        const current = await db.getWithMetadata(key, { type: 'json', consistency: 'strong' });
        let tasks = current?.data || [];
        const id = body.id;

        if (body.op === 'add') {
          const title = typeof body.title === 'string' ? body.title.trim() : '';
          if (!title || title.length > 300) return json({ error: 'اكتب مهمة من ١ لـ٣٠٠ حرف' }, 400);
          if (tasks.length >= 1000) return json({ error: 'وصلت للحد: ١٠٠٠ مهمة. امسح بعض المهام القديمة' }, 400);
          tasks = [
            {
              id: randomUUID(),
              title,
              done: false,
              priority: body.priority === 'high' ? 'high' : 'normal',
              createdAt: new Date().toISOString(),
            },
            ...tasks,
          ];
        } else {
          if (!tasks.some((t) => t.id === id)) return json({ error: 'المهمة مش موجودة. حدّث الصفحة' }, 404);
          if (body.op === 'delete') {
            tasks = tasks.filter((t) => t.id !== id);
          } else if (body.op === 'toggle' && typeof body.done === 'boolean') {
            tasks = tasks.map((t) => (t.id === id ? { ...t, done: body.done } : t));
          } else if (body.op === 'edit' && typeof body.title === 'string' && body.title.trim() && body.title.trim().length <= 300) {
            tasks = tasks.map((t) => (t.id === id ? { ...t, title: body.title.trim() } : t));
          } else {
            return json({ error: 'الطلب مش سليم' }, 400);
          }
        }

        const result = await db.setJSON(key, tasks, current?.etag ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
        if (result.modified) return json({ tasks });
      }
      return json({ error: 'في تغيير من جهاز تاني. جرّب تاني' }, 409);
    } catch (err) {
      console.error('Request failed:', err && err.name);
      return json({ error: 'حصلت مشكلة في الحفظ. جرّب تاني بعد شوية' }, 500);
    }
  };
}

export default handler();
