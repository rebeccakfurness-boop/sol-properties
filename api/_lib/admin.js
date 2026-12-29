// Admin area: password check, signed session cookies and private storage.
//
// Passwords are NOT stored in this repository. Each dashboard's password is
// read from a Vercel environment variable:
//   ADMIN_PASSWORD_DSL, ADMIN_PASSWORD_VILLA, ADMIN_PASSWORD_FAMILY
// plus ADMIN_SESSION_SECRET (a long random string used to sign cookies).
// Data is stored in a *private* Vercel Blob store (BLOB_READ_WRITE_TOKEN is
// added automatically when the store is connected to the project).
import crypto from 'node:crypto';

export const DASHBOARDS = {
  dsl: 'ADMIN_PASSWORD_DSL',
  villa: 'ADMIN_PASSWORD_VILLA',
  family: 'ADMIN_PASSWORD_FAMILY',
};
export const SESSION_HOURS = 12;

const secret = () => process.env.ADMIN_SESSION_SECRET || '';
export const isDash = d => Object.hasOwn(DASHBOARDS, d);
export const dashConfigured = d => !!(process.env[DASHBOARDS[d]] && secret());

const hmac = (key, v) => crypto.createHmac('sha256', key).update(v).digest();

export function passwordOk(dash, password) {
  const expected = process.env[DASHBOARDS[dash]];
  if (!expected || !secret() || typeof password !== 'string') return false;
  // Compare fixed-length digests so timing doesn't leak the password length
  return crypto.timingSafeEqual(hmac(secret(), `pw:${password}`), hmac(secret(), `pw:${expected}`));
}

// The token is tied to the current password, so changing a password signs everyone out.
const pwTag = dash => hmac(secret(), `tag:${process.env[DASHBOARDS[dash]] || ''}`).toString('base64url').slice(0, 10);

export function signSession(dash, now = Date.now()) {
  const exp = now + SESSION_HOURS * 3600e3;
  const body = `${dash}.${exp}.${pwTag(dash)}`;
  return `${body}.${hmac(secret(), body).toString('base64url')}`;
}

export function verifySession(token, dash, now = Date.now()) {
  if (!token || !secret()) return false;
  const parts = String(token).split('.');
  if (parts.length !== 4) return false;
  const [d, exp, tag, sig] = parts;
  const good = hmac(secret(), `${d}.${exp}.${tag}`);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== good.length || !crypto.timingSafeEqual(got, good)) return false;
  return d === dash && Number(exp) > now && tag === pwTag(dash);
}

export const cookieName = dash => `sol_admin_${dash}`;

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers?.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookie(dash, value, maxAge) {
  return `${cookieName(dash)}=${value}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export const unlocked = req => {
  const c = parseCookies(req);
  return Object.keys(DASHBOARDS).filter(d => verifySession(c[cookieName(d)], d));
};

// State-changing requests must carry this header; browsers won't send it cross-site without CORS.
export const csrfOk = req => req.headers?.['x-sol-admin'] === '1';

export function noStore(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
}

// ---------- storage ----------
let store = null;
export function setStore(s) { store = s; } // used by tests

export const storageConfigured = () => !!store || !!process.env.BLOB_READ_WRITE_TOKEN;

async function blobStore() {
  const sdk = await import('@vercel/blob');
  const readJSON = async (path) => {
    const r = await sdk.get(path, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    const text = await new Response(r.stream).text();
    return { text, etag: r.blob.etag };
  };
  return {
    async read(path) { return readJSON(path); },
    async write(path, text, { ifMatch, mustNotExist } = {}) {
      if (mustNotExist) {
        const exists = await sdk.head(path).catch(() => null);
        if (exists) { const e = new Error('conflict'); e.conflict = true; throw e; }
      }
      try {
        const r = await sdk.put(path, text, {
          access: 'private', addRandomSuffix: false, allowOverwrite: true,
          contentType: 'application/json', cacheControlMaxAge: 60, ...(ifMatch ? { ifMatch } : {}),
        });
        return { etag: r.etag };
      } catch (err) {
        if (err instanceof sdk.BlobPreconditionFailedError) { const e = new Error('conflict'); e.conflict = true; throw e; }
        throw err;
      }
    },
    async list(prefix) {
      const out = []; let cursor;
      do {
        const r = await sdk.list({ prefix, cursor, limit: 1000 });
        out.push(...r.blobs.map(b => ({ pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt).toISOString() })));
        cursor = r.hasMore ? r.cursor : undefined;
      } while (cursor);
      return out;
    },
    async del(paths) { if (paths.length) await sdk.del(paths); },
    async putFile(path, buffer, contentType) {
      await sdk.put(path, buffer, { access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType });
    },
    async getFile(path) {
      const r = await sdk.get(path, { access: 'private', useCache: false });
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      return { buffer: Buffer.from(await new Response(r.stream).arrayBuffer()), contentType: r.blob.contentType };
    },
  };
}

export async function getStore() {
  if (store) return store;
  return blobStore();
}

export const currentPath = dash => `accounts/${dash}/current.json`;
export const backupPrefix = dash => `accounts/${dash}/backups/`;
export const filesPrefix = dash => `accounts/${dash}/files/`;
export const BACKUP_EVERY_HOURS = 6;
export const BACKUPS_KEPT = 60;
