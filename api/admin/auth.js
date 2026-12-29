import { readBody, fail } from '../_lib/http.js';
import {
  DASHBOARDS, SESSION_HOURS, isDash, dashConfigured, passwordOk, signSession, sessionCookie,
  unlocked, csrfOk, noStore, storageConfigured,
} from '../_lib/admin.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export default async function handler(req, res) {
  noStore(res);
  if (req.method === 'GET') {
    return res.status(200).json({
      configured: Object.fromEntries(Object.keys(DASHBOARDS).map(d => [d, dashConfigured(d)])),
      unlocked: unlocked(req),
      storage: storageConfigured(),
    });
  }
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
  if (!csrfOk(req)) return fail(res, 403, 'Forbidden');

  const body = readBody(req);
  if (body.action === 'logout') {
    const targets = isDash(body.dashboard) ? [body.dashboard] : Object.keys(DASHBOARDS);
    res.setHeader('Set-Cookie', targets.map(d => sessionCookie(d, '', 0)));
    return res.status(200).json({ ok: true });
  }

  if (body.action === 'login') {
    const dash = body.dashboard;
    if (!isDash(dash)) return fail(res, 400, 'Unknown dashboard');
    if (!dashConfigured(dash)) return fail(res, 503, 'This dashboard has not been set up yet (password not configured on the server).');
    if (!passwordOk(dash, String(body.password || ''))) {
      await sleep(900); // slow down guessing
      return fail(res, 401, 'Incorrect password');
    }
    res.setHeader('Set-Cookie', sessionCookie(dash, signSession(dash), SESSION_HOURS * 3600));
    return res.status(200).json({ ok: true, dashboard: dash });
  }
  return fail(res, 400, 'Unknown action');
}
