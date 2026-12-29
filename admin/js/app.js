import { app, setRenderer, fetchStatus, login, logout, loadDashboard, paintStatus, saveNow } from './state.js';
import { DASHBOARDS } from './presets.js';
import { esc, toast, closeModal } from './ui.js';
import dashboard from './views/dashboard.js';
import * as banking from './views/banking.js';
import * as docs from './views/docs.js';
import contacts from './views/contacts.js';
import reports from './views/reports.js';
import tax from './views/tax.js';
import forecast from './views/forecast.js';
import * as accounting from './views/accounting.js';
import * as projects from './views/projects.js';
import bookings from './views/bookings.js';
import * as family from './views/family.js';
import yearend from './views/yearend.js';
import cashflow from './views/cashflow.js';
import tracker from './views/tracker.js';
import settings from './views/settings.js';

const VIEWS = {
  dashboard,
  bank: banking.accounts, account: banking.account, reconcile: banking.reconcile, import: banking.importer,
  sales: docs.list('sale'), purchases: docs.list('purchase'), invoice: docs.editor,
  contacts, reports, tax, forecast,
  accounts: accounting.chart, journals: accounting.journals, rules: accounting.rules,
  projects: projects.list, project: projects.detail,
  bookings,
  budgets: family.budgets, goals: family.goals, networth: family.networth, yearend, cashflow, tracker,
  settings,
};

const root = document.getElementById('app');
let current = null, params = [];

const MARK = `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M14 34a18 18 0 0 1 36 0" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M8 42c6 0 6-3 12-3s6 3 12 3 6-3 12-3 6 3 12 3M8 50c6 0 6-3 12-3s6 3 12 3 6-3 12-3 6 3 12 3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`;

function nav() {
  const d = app.dash, mod = DASHBOARDS[d].module;
  const link = (path, label) => {
    const active = (params[0] || 'dashboard') === path.split('/')[0] ? ' class="active"' : '';
    return `<a href="#/${d}/${path}"${active}>${esc(label)}</a>`;
  };
  const moduleLinks = mod === 'projects' ? link('projects', 'Construction projects')
    : mod === 'bookings' ? link('bookings', 'Bookings & occupancy')
    : link('tracker', 'Budget tracker') + link('cashflow', 'Cashflow plan 2027–29') + link('yearend', 'End of year & IRD') + link('budgets', 'Budgets') + link('goals', 'Savings goals') + link('networth', 'Net worth');
  return `
    <nav class="side" id="side">
      ${link('dashboard', 'Dashboard')}
      <h6>${esc(DASHBOARDS[d].subtitle)}</h6>${moduleLinks}
      <h6>Banking</h6>${link('bank', 'Bank accounts')}${link('reconcile', 'Reconcile')}${link('import', 'Import statement')}
      <h6>${mod === 'family' ? 'Money in & out' : 'Business'}</h6>${link('sales', mod === 'family' ? 'Money owed to us' : 'Invoices')}${link('purchases', mod === 'family' ? 'Bills to pay' : 'Bills')}${link('contacts', 'Contacts')}
      <h6>Planning</h6>${link('forecast', 'Cash flow forecast')}
      <h6>Accounting</h6>${link('reports', 'Reports')}${link('tax', 'Tax')}${link('accounts', 'Chart of accounts')}${link('journals', 'Manual journals')}${link('rules', 'Bank rules')}
      <h6>&nbsp;</h6>${link('settings', 'Settings & backups')}
    </nav>`;
}

function topbar() {
  const others = Object.values(DASHBOARDS);
  return `
    <header class="top">
      <button class="icon-btn menu" data-global="menu" aria-label="Menu">☰</button>
      <a class="brand" href="#/${app.dash}/dashboard">${MARK}<span><b>SOL</b> ACCOUNTS</span></a>
      <div class="switcher">
        <button class="switch-btn" data-global="switcher">${esc(app.data.settings.name)} <span>▾</span></button>
        <div class="switch-menu" hidden>
          ${others.map(o => `<a href="#/${o.id}/dashboard" class="${o.id === app.dash ? 'current' : ''}"><b>${esc(o.title)}</b><small>${esc(o.subtitle)}${app.unlocked.includes(o.id) ? '' : ' · 🔒'}</small></a>`).join('')}
        </div>
      </div>
      <span class="grow"></span>
      <span id="save-status" class="save-status"></span>
      <button class="btn small ghost-light" data-global="logout">Log out</button>
    </header>
    ${app.storage === 'local' ? `<div class="banner warn">Cloud storage isn't connected yet, so these accounts are saved <b>in this browser only</b>. Connect a private Vercel Blob store to keep them safe and use them on any device (see Settings).</div>` : ''}
    ${app.status === 'conflict' ? `<div class="banner error">These accounts were changed in another window or device. <button class="btn small" data-global="reload">Reload latest</button></div>` : ''}`;
}

function render() {
  if (!app.dash || !app.data) return;
  const view = VIEWS[params[0] || 'dashboard'] || dashboard;
  current = view;
  let body;
  try { body = view.render(params.slice(1)); }
  catch (err) { console.error(err); body = `<div class="card"><h2>Something went wrong</h2><p class="muted">${esc(err.message)}</p></div>`; }
  const scrollY = window.scrollY;
  const sameView = root.dataset.view === (params[0] || 'dashboard') + '/' + (params[1] || '');
  const focusId = document.activeElement?.id;
  root.innerHTML = `${topbar()}<div class="layout">${nav()}<main id="main">${body}</main></div>`;
  root.dataset.view = (params[0] || 'dashboard') + '/' + (params[1] || '');
  document.title = `${view.title ? (typeof view.title === 'function' ? view.title(params.slice(1)) : view.title) + ' · ' : ''}${app.data.settings.name} · Sol Accounts`;
  paintStatus();
  view.mount?.(root.querySelector('#main'), params.slice(1));
  if (sameView) { window.scrollTo(0, scrollY); if (focusId) document.getElementById(focusId)?.focus(); }
  else window.scrollTo(0, 0);
}
setRenderer(render);

// ---------- login ----------
function loginScreen(target, message = '') {
  app.dash = null; app.data = null;
  root.dataset.view = '';
  document.title = 'Admin login · Sol Properties';
  root.innerHTML = `
    <div class="login">
      <div class="login-card">
        <div class="login-brand">${MARK}<div><b>SOL</b> PROPERTIES<small>Admin · Accounts</small></div></div>
        <h1>${target ? esc(DASHBOARDS[target].title) : 'Choose a dashboard'}</h1>
        ${target ? `
          <p class="muted">${esc(DASHBOARDS[target].subtitle)}</p>
          ${app.configured[target] === false ? `<div class="banner error">This dashboard's password hasn't been set on the server yet.</div>` : ''}
          <form id="login-form" autocomplete="on">
            <input type="text" name="username" value="${esc(target)}" autocomplete="username" hidden>
            <label>Password<input type="password" name="password" id="pw" autocomplete="current-password" required autofocus></label>
            ${message ? `<p class="error-text">${esc(message)}</p>` : ''}
            <button class="btn primary block" type="submit">Unlock</button>
          </form>
          <a href="#/" class="back">← All dashboards</a>
        ` : `
          <p class="muted">Each business has its own password.</p>
          <div class="tiles">
            ${Object.values(DASHBOARDS).map(d => `
              <a class="tile" href="#/${d.id}/dashboard">
                <b>${esc(d.title)}</b><small>${esc(d.subtitle)}</small>
                <span>${app.unlocked.includes(d.id) ? 'Open →' : '🔒 Locked'}</span>
              </a>`).join('')}
          </div>
          ${app.unlocked.length ? `<button class="btn ghost block" data-global="logout">Log out of all dashboards</button>` : ''}
        `}
        <p class="fine">Private area for Sol Properties administrators. <a href="/">Back to website</a></p>
      </div>
    </div>`;
  const form = document.getElementById('login-form');
  form?.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button'); btn.disabled = true; btn.textContent = 'Checking…';
    const r = await login(target, form.password.value);
    if (r.ok) { app.unlocked = [...new Set([...app.unlocked, target])]; route(); }
    else loginScreen(target, r.json.error || 'Could not log in');
  });
}

// ---------- routing ----------
async function route() {
  closeModal();
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const dash = parts[0];
  if (!dash || !DASHBOARDS[dash]) return loginScreen(null);
  if (app.dash && app.dash !== dash && (app.status === 'unsaved' || app.status === 'saving')) await saveNow();
  if (!app.unlocked.includes(dash)) return loginScreen(dash);
  if (app.dash !== dash || !app.data) {
    root.innerHTML = '<div class="loading">Loading accounts…</div>';
    try {
      const r = await loadDashboard(dash);
      if (r === 'login') { app.unlocked = app.unlocked.filter(x => x !== dash); return loginScreen(dash, 'Your session has expired. Please log in again.'); }
    } catch (err) {
      root.innerHTML = `<div class="loading">Could not load accounts: ${esc(err.message)} <button class="btn" onclick="location.reload()">Try again</button></div>`;
      return;
    }
  }
  params = parts.slice(1);
  render();
}

// ---------- global events (delegated to the current view) ----------
root.addEventListener('click', async e => {
  const g = e.target.closest('[data-global]');
  if (g) {
    const k = g.dataset.global;
    if (k === 'menu') document.getElementById('side')?.classList.toggle('open');
    if (k === 'switcher') { const m = root.querySelector('.switch-menu'); m.hidden = !m.hidden; }
    if (k === 'reload') { app.data = null; app.status = 'saved'; route(); }
    if (k === 'logout') {
      if (app.status !== 'saved' && app.dash) await saveNow();
      await logout(); app.unlocked = []; app.dash = null; app.data = null; location.hash = '#/'; loginScreen(null);
    }
    return;
  }
  if (!e.target.closest('.switcher')) root.querySelector('.switch-menu')?.setAttribute('hidden', '');
  if (e.target.closest('.side a')) document.getElementById('side')?.classList.remove('open');
  const a = e.target.closest('[data-act]');
  if (a && current?.actions?.[a.dataset.act]) { e.preventDefault(); current.actions[a.dataset.act](a, e); }
});
root.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]');
  if (f && current?.forms?.[f.dataset.form]) { e.preventDefault(); current.forms[f.dataset.form](f, e); }
});
root.addEventListener('change', e => current?.onChange?.(e));
root.addEventListener('input', e => current?.onInput?.(e));
// Modals live outside #app; let views handle their actions too
document.body.addEventListener('click', e => {
  if (!e.target.closest('.modal-backdrop')) return;
  const a = e.target.closest('[data-act]');
  if (a && current?.actions?.[a.dataset.act]) { e.preventDefault(); current.actions[a.dataset.act](a, e); }
});

window.addEventListener('hashchange', route);
window.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

(async () => {
  try { await fetchStatus(); } catch { toast('Could not reach the server', 'error'); }
  route();
})();
