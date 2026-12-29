import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ADMIN_SESSION_SECRET = 'test-secret-0123456789';
process.env.ADMIN_PASSWORD_DSL = 'pw-dsl';
process.env.ADMIN_PASSWORD_VILLA = 'pw-villa';
delete process.env.ADMIN_PASSWORD_FAMILY;

const admin = await import('../api/_lib/admin.js');
const { default: auth } = await import('../api/admin/auth.js');
const { default: data } = await import('../api/admin/data.js');
const { default: filesApi } = await import('../api/admin/files.js');

// In-memory stand-in for the private Blob store
const files = new Map(); let n = 0;
admin.setStore({
  async read(p) { return files.get(p) || null; },
  async write(p, text, { ifMatch, mustNotExist } = {}) {
    const cur = files.get(p);
    if ((mustNotExist && cur) || (ifMatch && (!cur || cur.etag !== ifMatch))) { const e = new Error('conflict'); e.conflict = true; throw e; }
    const etag = `e${++n}`; files.set(p, { text, etag, uploadedAt: new Date().toISOString() }); return { etag };
  },
  async list(prefix) { return [...files].filter(([k]) => k.startsWith(prefix)).map(([pathname, v]) => ({ pathname, size: v.text.length, uploadedAt: v.uploadedAt })); },
  async del(paths) { paths.forEach(p => files.delete(p)); },
  async putFile(p, buffer, contentType) { files.set(p, { buffer, contentType }); },
  async getFile(p) { return files.get(p) || null; },
});

function res() {
  return { statusCode: 0, body: null, headers: {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; } };
}
const req = (method, { body, cookie, query, csrf = true } = {}) => ({ method, body, query: query || {}, headers: { ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-sol-admin': '1' } : {}) } });

async function login(dashboard, password) {
  const r = res();
  await auth(req('POST', { body: { action: 'login', dashboard, password } }), r);
  return r;
}
const cookieFrom = r => [].concat(r.headers['set-cookie'])[0].split(';')[0];

test('status reports configured dashboards', async () => {
  const r = res();
  await auth(req('GET'), r);
  assert.deepEqual(r.body.configured, { dsl: true, villa: true, family: false });
  assert.deepEqual(r.body.unlocked, []);
});

test('wrong password is rejected, right one sets a secure cookie', async () => {
  const bad = await login('dsl', 'nope');
  assert.equal(bad.statusCode, 401);
  const wrongDash = await login('villa', 'pw-dsl');
  assert.equal(wrongDash.statusCode, 401);
  const unset = await login('family', '');
  assert.equal(unset.statusCode, 503);
  const ok = await login('dsl', 'pw-dsl');
  assert.equal(ok.statusCode, 200);
  const c = [].concat(ok.headers['set-cookie'])[0];
  assert.match(c, /HttpOnly/); assert.match(c, /Secure/); assert.match(c, /SameSite=Strict/);
});

test('login requires the CSRF header', async () => {
  const r = res();
  await auth(req('POST', { body: { action: 'login', dashboard: 'dsl', password: 'pw-dsl' }, csrf: false }), r);
  assert.equal(r.statusCode, 403);
});

test('a session only unlocks its own dashboard and expires', async () => {
  const cookie = cookieFrom(await login('dsl', 'pw-dsl'));
  const r = res();
  await auth(req('GET', { cookie }), r);
  assert.deepEqual(r.body.unlocked, ['dsl']);
  const token = cookie.split('=')[1];
  assert.equal(admin.verifySession(token, 'villa'), false);
  assert.equal(admin.verifySession(token, 'dsl', Date.now() + 13 * 3600e3), false);
  const forged = token.replace(/^dsl/, 'villa');
  assert.equal(admin.verifySession(forged, 'villa'), false);
});

test('changing the password signs existing sessions out', async () => {
  const token = cookieFrom(await login('villa', 'pw-villa')).split('=')[1];
  assert.equal(admin.verifySession(token, 'villa'), true);
  process.env.ADMIN_PASSWORD_VILLA = 'new-pw';
  assert.equal(admin.verifySession(token, 'villa'), false);
  process.env.ADMIN_PASSWORD_VILLA = 'pw-villa';
});

test('data is protected and saved with conflict detection', async () => {
  const r0 = res();
  await data(req('GET', { query: { d: 'dsl' } }), r0);
  assert.equal(r0.statusCode, 401);

  const cookie = cookieFrom(await login('dsl', 'pw-dsl'));
  const villaAttempt = res();
  await data(req('GET', { cookie, query: { d: 'villa' } }), villaAttempt);
  assert.equal(villaAttempt.statusCode, 401, 'DSL login cannot read villa data');

  const r1 = res();
  await data(req('GET', { cookie, query: { d: 'dsl' } }), r1);
  assert.deepEqual(r1.body, { data: null, etag: null });

  const r2 = res();
  await data(req('PUT', { cookie, query: { d: 'dsl' }, body: { data: { dashboard: 'dsl', settings: {}, n: 1 }, etag: null } }), r2);
  assert.equal(r2.statusCode, 200);
  const etag = r2.body.etag;

  const again = res(); // second "new file" save must not clobber
  await data(req('PUT', { cookie, query: { d: 'dsl' }, body: { data: { dashboard: 'dsl', n: 9 }, etag: null } }), again);
  assert.equal(again.statusCode, 409);

  const r3 = res();
  await data(req('PUT', { cookie, query: { d: 'dsl' }, body: { data: { dashboard: 'dsl', n: 2 }, etag } }), r3);
  assert.equal(r3.statusCode, 200);

  const stale = res();
  await data(req('PUT', { cookie, query: { d: 'dsl' }, body: { data: { dashboard: 'dsl', n: 3 }, etag } }), stale);
  assert.equal(stale.statusCode, 409);

  const wrongDash = res();
  await data(req('PUT', { cookie, query: { d: 'dsl' }, body: { data: { dashboard: 'villa' }, etag: r3.body.etag } }), wrongDash);
  assert.equal(wrongDash.statusCode, 400);

  const r4 = res();
  await data(req('GET', { cookie, query: { d: 'dsl' } }), r4);
  assert.equal(r4.body.data.n, 2);

  const b = res();
  await data(req('GET', { cookie, query: { d: 'dsl', backups: '1' } }), b);
  assert.equal(b.body.backups.length, 1, 'first save creates a backup; the second is within 6 hours');

  const rs = res();
  await data(req('POST', { cookie, query: { d: 'dsl' }, body: { restore: b.body.backups[0].pathname, etag: r3.body.etag } }), rs);
  assert.equal(rs.statusCode, 200);
  assert.equal(rs.body.data.n, 1);

  const evil = res();
  await data(req('POST', { cookie, query: { d: 'dsl' }, body: { restore: 'accounts/villa/current.json' } }), evil);
  assert.equal(evil.statusCode, 400);
});

test('documents upload and download only for the logged-in dashboard', async () => {
  const cookie = cookieFrom(await login('dsl', 'pw-dsl'));
  const up = res();
  await filesApi(req('POST', { cookie, query: { d: 'dsl' }, body: { name: 'Prior year accounts 2025.pdf', data: Buffer.from('%PDF-1.4 test').toString('base64') } }), up);
  assert.equal(up.statusCode, 200);
  assert.match(up.body.path, /^accounts\/dsl\/files\/[a-f0-9]{12}-Prior-year-accounts-2025\.pdf$/);
  const bad = res();
  await filesApi(req('POST', { cookie, query: { d: 'dsl' }, body: { name: 'x.exe', data: 'AAAA' } }), bad);
  assert.equal(bad.statusCode, 400);
  const get = res();
  await filesApi(req('GET', { cookie, query: { d: 'dsl', path: up.body.path }, csrf: false }), get);
  assert.equal(get.statusCode, 200);
  assert.equal(get.body.toString(), '%PDF-1.4 test');
  assert.equal(get.headers['content-type'], 'application/pdf');
  const other = res();
  await filesApi(req('GET', { cookie, query: { d: 'villa', path: up.body.path }, csrf: false }), other);
  assert.equal(other.statusCode, 401);
  const traverse = res();
  await filesApi(req('GET', { cookie, query: { d: 'dsl', path: 'accounts/villa/current.json' }, csrf: false }), traverse);
  assert.equal(traverse.statusCode, 400);
  const del = res();
  await filesApi(req('DELETE', { cookie, query: { d: 'dsl' }, body: { path: up.body.path } }), del);
  assert.equal(del.statusCode, 200);
});
