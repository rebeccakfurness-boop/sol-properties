// Shared app state, saving and navigation. Views import from here.
import { buildPostings } from './ledger.js';
import { migrate } from './presets.js';
import { toast } from './ui.js';

export const app = {
  dash: null,        // 'dsl' | 'villa' | 'family'
  data: null,
  etag: null,
  storage: 'cloud',  // or 'local' when the Blob store isn't connected
  status: 'saved',   // saved | saving | unsaved | error | conflict
  unlocked: [],
  configured: {},
  ui: {},            // per-screen UI state (filters, tabs) — not saved
};

let renderFn = () => {};
export const setRenderer = fn => { renderFn = fn; };
export const rerender = () => renderFn();

let postingsCache = null, postingsFor = null;
export function P() {
  if (postingsFor !== app.data) { postingsCache = buildPostings(app.data); postingsFor = app.data; }
  return postingsCache;
}
export const cur = () => app.data.settings.baseCurrency;
export const go = (path) => { location.hash = `#/${app.dash}/${path}`; };

// ---------- API ----------
async function api(url, { method = 'GET', body } = {}) {
  const r = await fetch(url, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Sol-Admin': '1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = {};
  try { json = await r.json(); } catch {}
  return { status: r.status, ok: r.ok, json };
}

// Documents (sent as base64 JSON to the private Blob store)
export async function uploadFile(file) {
  const data = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  return api(`/api/admin/files?d=${app.dash}`, { method: 'POST', body: { name: file.name, data } });
}
export const deleteFile = path => api(`/api/admin/files?d=${app.dash}`, { method: 'DELETE', body: { path } });

export async function fetchStatus() {
  const r = await api('/api/admin/auth');
  if (r.ok) { app.unlocked = r.json.unlocked || []; app.configured = r.json.configured || {}; }
  return r;
}
export const login = (dashboard, password) => api('/api/admin/auth', { method: 'POST', body: { action: 'login', dashboard, password } });
export const logout = (dashboard) => api('/api/admin/auth', { method: 'POST', body: { action: 'logout', dashboard } });

const localKey = dash => `sol-accounts-${dash}`;

// Load a dashboard's file. Returns 'ok' | 'login'.
export async function loadDashboard(dash) {
  const r = await api(`/api/admin/data?d=${dash}`);
  if (r.status === 401) return 'login';
  if (r.status === 503 && r.json.code === 'no-storage') {
    app.storage = 'local';
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(localKey(dash)) || 'null'); } catch {}
    app.dash = dash; app.data = migrate(saved, dash); app.etag = null; app.status = 'saved';
    if (!saved) saveLocal();
    return 'ok';
  }
  if (!r.ok) throw new Error(r.json.error || `Could not load (${r.status})`);
  app.storage = 'cloud';
  app.dash = dash;
  app.data = migrate(r.json.data, dash);
  app.etag = r.json.etag;
  app.status = 'saved';
  if (!r.json.data) await saveNow(); // first visit: create the file
  return 'ok';
}

function saveLocal() {
  try { localStorage.setItem(localKey(app.dash), JSON.stringify(app.data)); app.status = 'saved'; }
  catch { app.status = 'error'; toast('Could not save in this browser (storage full?)', 'error'); }
}

let timer = null, inflight = null, again = false;
export function scheduleSave() {
  app.status = 'unsaved'; paintStatus();
  clearTimeout(timer);
  timer = setTimeout(saveNow, 900);
}

export async function saveNow() {
  clearTimeout(timer);
  if (app.storage === 'local') { saveLocal(); paintStatus(); return; }
  if (app.status === 'conflict') return;
  if (inflight) { again = true; return inflight; }
  app.status = 'saving'; paintStatus();
  const snapshot = app.data;
  inflight = api(`/api/admin/data?d=${app.dash}`, { method: 'PUT', body: { data: snapshot, etag: app.etag } })
    .then(r => {
      if (r.ok) { app.etag = r.json.etag; app.status = again ? 'unsaved' : 'saved'; }
      else if (r.status === 409) { app.status = 'conflict'; toast(r.json.error, 'error'); }
      else if (r.status === 401) { app.status = 'error'; toast('Your session has expired — please log in again. Your latest changes are not saved yet.', 'error'); }
      else { app.status = 'error'; toast(r.json.error || 'Save failed — retrying shortly', 'error'); setTimeout(() => app.status === 'error' && saveNow(), 8000); }
    })
    .catch(() => { app.status = 'error'; toast('You appear to be offline — changes will save when you reconnect', 'warn'); setTimeout(saveNow, 8000); })
    .finally(() => { inflight = null; paintStatus(); if (again) { again = false; saveNow(); } });
  return inflight;
}

export function paintStatus() {
  const el = document.getElementById('save-status'); if (!el) return;
  const text = {
    saved: app.storage === 'local' ? 'Saved in this browser' : 'All changes saved',
    saving: 'Saving…', unsaved: 'Unsaved changes', error: 'Not saved — retrying', conflict: 'Changed elsewhere — reload',
  }[app.status];
  el.textContent = text; el.className = `save-status ${app.status}`;
}

// Apply a change, recompute and save.
export function commit(mutate, message) {
  mutate(app.data);
  app.data = { ...app.data }; // new identity → postings recomputed
  scheduleSave();
  rerender();
  if (message) toast(message);
}

export async function restoreBackup(pathname) {
  const r = await api(`/api/admin/data?d=${app.dash}`, { method: 'POST', body: { restore: pathname, etag: app.etag } });
  if (!r.ok) throw new Error(r.json.error || 'Restore failed');
  app.data = migrate(r.json.data, app.dash); app.etag = r.json.etag; app.status = 'saved';
}
export const listBackups = () => api(`/api/admin/data?d=${app.dash}&backups=1`);

window.addEventListener('beforeunload', e => {
  if (app.status === 'unsaved' || app.status === 'saving' || app.status === 'error') { e.preventDefault(); e.returnValue = ''; }
});
