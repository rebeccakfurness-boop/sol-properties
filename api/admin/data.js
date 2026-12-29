import { readBody, fail } from '../_lib/http.js';
import {
  isDash, unlocked, csrfOk, noStore, storageConfigured, getStore,
  currentPath, backupPrefix, BACKUP_EVERY_HOURS, BACKUPS_KEPT,
} from '../_lib/admin.js';

export const config = { api: { bodyParser: { sizeLimit: '4mb' } } };

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

async function backupIfDue(store, dash, text) {
  const list = (await store.list(backupPrefix(dash))).sort((a, b) => a.pathname.localeCompare(b.pathname));
  const last = list[list.length - 1];
  if (last && Date.now() - new Date(last.uploadedAt).getTime() < BACKUP_EVERY_HOURS * 3600e3) return;
  await store.write(`${backupPrefix(dash)}${stamp()}.json`, text);
  const old = list.slice(0, Math.max(0, list.length + 1 - BACKUPS_KEPT)).map(b => b.pathname);
  await store.del(old);
}

export default async function handler(req, res) {
  noStore(res);
  const dash = String(req.query?.d || '');
  if (!isDash(dash)) return fail(res, 400, 'Unknown dashboard');
  if (!unlocked(req).includes(dash)) return fail(res, 401, 'Please log in');
  if (!storageConfigured()) return res.status(503).json({ error: 'Cloud storage is not connected', code: 'no-storage' });
  if (req.method !== 'GET' && !csrfOk(req)) return fail(res, 403, 'Forbidden');

  const store = await getStore();
  try {
    if (req.method === 'GET' && req.query?.backups) {
      const list = (await store.list(backupPrefix(dash))).sort((a, b) => b.pathname.localeCompare(a.pathname));
      return res.status(200).json({ backups: list });
    }

    if (req.method === 'GET') {
      const cur = await store.read(currentPath(dash));
      if (!cur) return res.status(200).json({ data: null, etag: null });
      return res.status(200).json({ data: JSON.parse(cur.text), etag: cur.etag });
    }

    if (req.method === 'PUT') {
      const { data, etag } = readBody(req);
      if (!data || typeof data !== 'object' || data.dashboard !== dash) return fail(res, 400, 'Invalid data');
      data.savedAt = new Date().toISOString();
      const text = JSON.stringify(data);
      const r = await store.write(currentPath(dash), text, etag ? { ifMatch: etag } : { mustNotExist: true });
      await backupIfDue(store, dash, text).catch(err => console.error('backup failed', err));
      return res.status(200).json({ etag: r.etag, savedAt: data.savedAt });
    }

    if (req.method === 'POST') {
      const { restore, etag } = readBody(req);
      if (typeof restore !== 'string' || !restore.startsWith(backupPrefix(dash)) || restore.includes('..')) return fail(res, 400, 'Invalid backup');
      const b = await store.read(restore);
      if (!b) return fail(res, 404, 'Backup not found');
      const cur = await store.read(currentPath(dash));
      if (cur) await store.write(`${backupPrefix(dash)}${stamp()}-before-restore.json`, cur.text);
      const r = await store.write(currentPath(dash), b.text, etag ? { ifMatch: etag } : {});
      return res.status(200).json({ data: JSON.parse(b.text), etag: r.etag });
    }
    return fail(res, 405, 'Method not allowed');
  } catch (err) {
    if (err.conflict) return res.status(409).json({ error: 'These accounts were changed in another window or device. Reload to get the latest version.', code: 'conflict' });
    console.error('admin data error', err);
    return fail(res, 500, 'Storage error — please try again');
  }
}
