// Private document storage for the admin area (e.g. the accountant's
// prior-year accounts, tax certificates). Files are sent as base64 JSON
// and stored in the private Blob store; only a logged-in session for the
// same dashboard can download them.
import crypto from 'node:crypto';
import { readBody, fail } from '../_lib/http.js';
import { isDash, unlocked, csrfOk, noStore, storageConfigured, getStore, filesPrefix } from '../_lib/admin.js';

export const config = { api: { bodyParser: { sizeLimit: '4.4mb' } } };

const MAX_BYTES = 3 * 1024 * 1024; // base64 must stay under Vercel's 4.5 MB request limit
const TYPES = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', heic: 'image/heic',
  csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', txt: 'text/plain',
};
const safeName = n => String(n || 'file').normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-80) || 'file';

export default async function handler(req, res) {
  noStore(res);
  const dash = String(req.query?.d || '');
  if (!isDash(dash)) return fail(res, 400, 'Unknown dashboard');
  if (!unlocked(req).includes(dash)) return fail(res, 401, 'Please log in');
  if (!storageConfigured()) return res.status(503).json({ error: 'Cloud storage is not connected', code: 'no-storage' });
  if (req.method !== 'GET' && !csrfOk(req)) return fail(res, 403, 'Forbidden');
  const store = await getStore();
  try {
    if (req.method === 'GET') {
      const path = String(req.query?.path || '');
      if (!path.startsWith(filesPrefix(dash)) || path.includes('..')) return fail(res, 400, 'Invalid file');
      const f = await store.getFile(path);
      if (!f) return fail(res, 404, 'File not found');
      const name = path.slice(filesPrefix(dash).length).replace(/^[a-f0-9]{12}-/, '');
      res.setHeader('Content-Type', f.contentType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `${req.query?.download ? 'attachment' : 'inline'}; filename="${name.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
      return res.status(200).send(f.buffer);
    }
    if (req.method === 'POST') {
      const { name, data } = readBody(req);
      const clean = safeName(name);
      const ext = clean.split('.').pop().toLowerCase();
      if (!TYPES[ext]) return fail(res, 400, 'Upload a PDF, image, spreadsheet, Word or CSV file');
      if (typeof data !== 'string') return fail(res, 400, 'No file');
      const buffer = Buffer.from(data, 'base64');
      if (!buffer.length) return fail(res, 400, 'The file is empty');
      if (buffer.length > MAX_BYTES) return fail(res, 413, 'Files must be 3 MB or smaller');
      const path = `${filesPrefix(dash)}${crypto.randomBytes(6).toString('hex')}-${clean}`;
      await store.putFile(path, buffer, TYPES[ext]);
      return res.status(200).json({ path, name: clean, size: buffer.length, type: TYPES[ext] });
    }
    if (req.method === 'DELETE') {
      const { path } = readBody(req);
      if (typeof path !== 'string' || !path.startsWith(filesPrefix(dash)) || path.includes('..')) return fail(res, 400, 'Invalid file');
      await store.del([path]);
      return res.status(200).json({ ok: true });
    }
    return fail(res, 405, 'Method not allowed');
  } catch (err) {
    console.error('admin files error', err);
    return fail(res, 500, 'Storage error — please try again');
  }
}
