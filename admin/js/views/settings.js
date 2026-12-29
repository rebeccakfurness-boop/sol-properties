import { app, commit, rerender, listBackups, restoreBackup, saveNow } from '../state.js';
import * as L from '../ledger.js';
import { CURRENCIES, migrate } from '../presets.js';
import { esc, fdate, monthName, options, toast, confirmBox, download, csv } from '../ui.js';

const D = () => app.data;

export default {
  title: 'Settings',
  render() {
    const d = D(), s = d.settings;
    const hasTx = d.bankTx.length || d.invoices.length || d.journals.length;
    const bk = app.ui.backups;
    return `
      <div class="page-head"><div><h1>Settings</h1></div></div>
      <form class="card" data-form="org">
        <h2>Business details</h2>
        <div class="form-grid">
          <label>Display name<input name="name" value="${esc(s.name)}" required></label>
          <label>Legal / trading name (on invoices)<input name="legalName" value="${esc(s.legalName)}"></label>
          <label>Tax number (NPWP / IRD)<input name="taxNumber" value="${esc(s.taxNumber)}"></label>
          <label>Email<input name="email" value="${esc(s.email)}"></label>
          <label>Phone<input name="phone" value="${esc(s.phone)}"></label>
          <label class="span2">Address<textarea name="address" rows="2">${esc(s.address)}</textarea></label>
        </div>
        <h2>Accounting</h2>
        <div class="form-grid">
          <label>Base currency<select name="baseCurrency" ${hasTx ? 'disabled' : ''}>${options(CURRENCIES.map(x => ({ id: x, name: x })), s.baseCurrency)}</select>${hasTx ? '<small class="muted">Locked once transactions exist.</small>' : ''}</label>
          <label>Financial year starts<select name="fyStartMonth">${options(Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), name: monthName(i + 1) })), String(s.fyStartMonth))}</select></label>
          <label>Invoice prefix<input name="invoicePrefix" value="${esc(s.invoicePrefix)}"></label>
          <label>Next invoice number<input type="number" name="nextInvoiceNo" value="${esc(s.nextInvoiceNo)}"></label>
          <label>Default payment terms (days)<input type="number" name="paymentTermsDays" value="${esc(s.paymentTermsDays)}"></label>
          <label class="span2">Default invoice notes (bank details, terms)<textarea name="invoiceNotes" rows="3">${esc(s.invoiceNotes || '')}</textarea></label>
        </div>
        <h2>Exchange rates</h2>
        <p class="muted small">Used to convert foreign-currency bank accounts and invoices into ${esc(s.baseCurrency)}. 1 unit of each currency = ? ${esc(s.baseCurrency)}.</p>
        <div class="form-grid four">${CURRENCIES.filter(x => x !== s.baseCurrency).map(x => `<label>${x}<input type="number" step="any" name="fx_${x}" value="${esc(s.fxRates?.[x] ?? '')}"></label>`).join('')}</div>
        <div class="form-actions"><span class="grow"></span><button class="btn primary">Save settings</button></div>
      </form>

      <section class="card">
        <h2>Backups & export</h2>
        ${app.storage === 'cloud' ? `<p class="muted">Your accounts are saved to private cloud storage after every change. A restore point is kept every 6 hours (the last 60 are kept).</p>
          <div class="row-actions"><button class="btn" data-act="list-backups">Show restore points</button></div>
          ${bk ? (bk.length ? `<table class="t compact"><tbody>${bk.slice(0, 30).map(b => `<tr><td>${esc(new Date(b.uploadedAt).toLocaleString())}</td><td class="muted">${Math.round(b.size / 1024)} KB</td><td><button class="btn small" data-act="restore" data-p="${esc(b.pathname)}">Restore</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">No restore points yet.</p>') : ''}`
        : `<div class="banner warn">Cloud storage isn't connected — data is only in this browser. Download a backup regularly.</div>`}
        <div class="row-actions">
          <button class="btn" data-act="export-json">Download full backup (.json)</button>
          <button class="btn" data-act="export-csv">Download all transactions (.csv)</button>
          <label class="btn ghost">Restore from a backup file<input type="file" id="import-json" accept=".json,application/json" hidden></label>
        </div>
      </section>

      <section class="card">
        <h2>Security</h2>
        <p class="muted">Each dashboard has its own password, stored only on the server (Vercel environment variables <code>ADMIN_PASSWORD_DSL</code>, <code>ADMIN_PASSWORD_VILLA</code>, <code>ADMIN_PASSWORD_FAMILY</code>). Sessions last 12 hours. Changing a password in Vercel (then redeploying) signs everyone out of that dashboard.</p>
        <p class="muted small">Last saved: ${d.savedAt ? esc(new Date(d.savedAt).toLocaleString()) : '—'}</p>
      </section>`;
  },
  forms: {
    org(f) {
      const v = Object.fromEntries(new FormData(f));
      commit(dd => {
        const s = dd.settings;
        for (const k of ['name', 'legalName', 'taxNumber', 'email', 'phone', 'address', 'invoicePrefix', 'invoiceNotes']) s[k] = (v[k] ?? s[k] ?? '').trim();
        if (v.baseCurrency) s.baseCurrency = v.baseCurrency;
        s.fyStartMonth = Number(v.fyStartMonth) || 1;
        s.nextInvoiceNo = Number(v.nextInvoiceNo) || s.nextInvoiceNo;
        s.paymentTermsDays = Number(v.paymentTermsDays) || 0;
        s.fxRates = { ...s.fxRates };
        for (const x of CURRENCIES) if (v[`fx_${x}`] !== undefined && v[`fx_${x}`] !== '') s.fxRates[x] = Number(v[`fx_${x}`]);
        delete s.fxRates[s.baseCurrency];
      }, 'Settings saved');
    },
  },
  actions: {
    'list-backups': async () => {
      const r = await listBackups();
      if (!r.ok) return toast(r.json.error || 'Could not list backups', 'error');
      app.ui.backups = r.json.backups; rerender();
    },
    restore: async el => {
      if (!await confirmBox('Restore this version? Your current data will be saved as a restore point first, so you can undo this.', { ok: 'Restore' })) return;
      try { await restoreBackup(el.dataset.p); app.ui.backups = null; toast('Restored'); rerender(); }
      catch (err) { toast(err.message, 'error'); }
    },
    'export-json': () => download(`${app.dash}-accounts-${L.todayISO()}.json`, JSON.stringify(D(), null, 1), 'application/json'),
    'export-csv': () => {
      const d = D();
      const rows = [['Date', 'Bank account', 'Description', 'Reference', 'Amount', 'Status']];
      for (const t of [...d.bankTx].sort((a, b) => a.date.localeCompare(b.date))) rows.push([t.date, L.byId(d.bankAccounts, t.bankAccountId)?.name, t.description, t.reference, t.amount, t.status]);
      download(`${app.dash}-transactions-${L.todayISO()}.csv`, csv(rows));
    },
  },
  async onChange(e) {
    if (e.target.id !== 'import-json') return;
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.dashboard !== app.dash) return toast(`That backup belongs to a different dashboard (${data.dashboard || 'unknown'})`, 'error');
      if (!await confirmBox(`Replace all ${D().settings.name} data with this backup from ${data.savedAt ? fdate(data.savedAt.slice(0, 10)) : 'an unknown date'}?`, { ok: 'Replace', danger: true })) return;
      commit(dd => { for (const k of Object.keys(dd)) delete dd[k]; Object.assign(dd, migrate(data, app.dash)); }, 'Backup restored');
      await saveNow();
    } catch { toast('That file is not a valid backup', 'error'); }
  },
};
