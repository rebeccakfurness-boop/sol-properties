// Small UI helpers shared by every screen.
import { ACCOUNT_TYPES, todayISO } from './ledger.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmtCache = {};
export function money(n, cur = 'IDR', { plain = false } = {}) {
  const v = Number(n) || 0;
  const digits = cur === 'IDR' ? 0 : 2;
  const key = cur + digits;
  fmtCache[key] = fmtCache[key] || new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const s = fmtCache[key].format(Math.abs(v));
  if (plain) return (v < 0 ? '-' : '') + s;
  const sym = { IDR: 'Rp ', USD: 'US$', AUD: 'A$', NZD: 'NZ$', EUR: '€', GBP: '£', SGD: 'S$' }[cur] ?? cur + ' ';
  return (v < 0 ? '−' : '') + sym + s;
}
// Short form for chart labels: Rp 1.2bn / 350m / 25k
export function short(n, cur = 'IDR') {
  const v = Math.abs(Number(n) || 0), sgn = n < 0 ? '−' : '';
  const sym = { IDR: 'Rp', USD: '$', AUD: '$', NZD: '$', EUR: '€', GBP: '£', SGD: '$' }[cur] ?? '';
  if (v >= 1e9) return `${sgn}${sym}${(v / 1e9).toFixed(v >= 1e10 ? 0 : 1)}bn`;
  if (v >= 1e6) return `${sgn}${sym}${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}m`;
  if (v >= 1e3) return `${sgn}${sym}${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}k`;
  return `${sgn}${sym}${Math.round(v)}`;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fdate(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-');
  return `${Number(d)} ${MON[Number(m) - 1]} ${y}`;
}
export const fmonth = s => { const [y, m] = s.split('-'); return `${MON[Number(m) - 1]} ${y.slice(2)}`; };
export const monthName = m => MON[m - 1];

export const pct = n => `${(Number(n) || 0).toFixed(Math.abs(n) >= 10 ? 0 : 1)}%`;

export function options(list, selected, { blank, value = x => x.id, label = x => x.name } = {}) {
  let h = blank !== undefined ? `<option value="">${esc(blank)}</option>` : '';
  for (const x of list) h += `<option value="${esc(value(x))}"${String(value(x)) === String(selected ?? '') ? ' selected' : ''}>${esc(label(x))}</option>`;
  return h;
}

export function accountOptions(data, selected, { types, blank = '— choose account —', includeBank = false } = {}) {
  let h = blank !== null ? `<option value="">${esc(blank)}</option>` : '';
  for (const [type, meta] of Object.entries(ACCOUNT_TYPES)) {
    if (types && !types.includes(type)) continue;
    if (type === 'bank' && !includeBank) continue;
    const list = data.accounts.filter(a => a.type === type && (!a.archived || a.id === selected) && a.system !== 'ar' && a.system !== 'ap');
    if (!list.length) continue;
    h += `<optgroup label="${esc(meta.label)}">`;
    for (const a of list) h += `<option value="${a.id}"${a.id === selected ? ' selected' : ''}>${esc(a.code)} · ${esc(a.name)}</option>`;
    h += '</optgroup>';
  }
  return h;
}

export const taxOptions = (data, selected) => options(data.taxRates, selected || 'none', { label: t => t.name });
export const contactOptions = (data, selected, blank = '— none —') => options([...data.contacts].sort((a, b) => a.name.localeCompare(b.name)), selected, { blank });

export function formObject(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else if (el.type === 'number') o[el.name] = el.value === '' ? '' : Number(el.value);
    else o[el.name] = el.value.trim();
  }
  return o;
}

// ---------- modal / toast ----------
let modalEl = null;
export function closeModal() { if (modalEl) { modalEl.remove(); modalEl = null; document.body.classList.remove('modal-open'); } }

export function modal({ title, body, submit = 'Save', onSubmit, wide = false, danger, onDanger, onMount, cancel = 'Cancel' }) {
  closeModal();
  modalEl = document.createElement('div');
  modalEl.className = 'modal-backdrop';
  modalEl.innerHTML = `
    <form class="modal${wide ? ' wide' : ''}" novalidate>
      <header><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-close aria-label="Close">×</button></header>
      <div class="modal-body">${body}</div>
      <footer>
        ${danger ? `<button type="button" class="btn danger-text" data-danger>${esc(danger)}</button>` : ''}
        <span class="grow"></span>
        ${cancel ? `<button type="button" class="btn ghost" data-close>${esc(cancel)}</button>` : ''}
        ${submit ? `<button type="submit" class="btn primary">${esc(submit)}</button>` : ''}
      </footer>
    </form>`;
  document.body.appendChild(modalEl);
  document.body.classList.add('modal-open');
  const form = modalEl.querySelector('form');
  modalEl.addEventListener('click', e => { if (e.target === modalEl || e.target.closest('[data-close]')) closeModal(); });
  modalEl.querySelector('[data-danger]')?.addEventListener('click', async () => { if (await onDanger?.(form) !== false) closeModal(); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const missing = [...form.querySelectorAll('[required]')].find(el => !el.value.trim());
    if (missing) { missing.focus(); missing.classList.add('invalid'); toast('Please fill in the highlighted field', 'warn'); return; }
    const r = await onSubmit?.(formObject(form), form);
    if (r !== false) closeModal();
  });
  onMount?.(form);
  setTimeout(() => { if (!form.contains(document.activeElement)) form.querySelector('input:not([type=hidden]):not([readonly]), select, textarea')?.focus(); }, 30);
  return form;
}

export function confirmBox(message, { ok = 'Confirm', danger = false } = {}) {
  return new Promise(resolve => {
    modal({ title: 'Please confirm', body: `<p>${esc(message)}</p>`, submit: ok, onSubmit: () => resolve(true) });
    modalEl.querySelector('[type=submit]').classList.toggle('danger', danger);
    modalEl.addEventListener('click', e => { if (e.target === modalEl || e.target.closest('[data-close]')) resolve(false); });
  });
}

export function toast(msg, type = 'ok') {
  let box = document.getElementById('toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = `toast ${type}`; t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.classList.add('out'), 3200);
  setTimeout(() => t.remove(), 3700);
}

// ---------- charts (plain SVG) ----------
export function barChart(rows, { cur, keys = ['in', 'out'], colors = ['#4e5236', '#c9b99b'], labels = ['Money in', 'Money out'], height = 200 } = {}) {
  const W = 560, H = height, padL = 54, padB = 26, padT = 10;
  const max = Math.max(1, ...rows.flatMap(r => keys.map(k => Math.abs(r[k] || 0))));
  const gw = (W - padL) / Math.max(1, rows.length), bw = Math.min(22, gw / (keys.length + 1.2));
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(labels.join(' vs '))} chart">`;
  for (let i = 0; i <= 3; i++) {
    const y = padT + (H - padT - padB) * i / 3, v = max * (1 - i / 3);
    s += `<line x1="${padL}" x2="${W}" y1="${y}" y2="${y}" class="grid"/><text x="${padL - 8}" y="${y + 4}" text-anchor="end" class="axis">${esc(short(v, cur))}</text>`;
  }
  rows.forEach((r, i) => {
    const x0 = padL + gw * i + (gw - bw * keys.length - 4 * (keys.length - 1)) / 2;
    keys.forEach((k, j) => {
      const v = Math.abs(r[k] || 0), h = (H - padT - padB) * v / max;
      s += `<rect x="${x0 + j * (bw + 4)}" y="${H - padB - h}" width="${bw}" height="${Math.max(h, v ? 1 : 0)}" rx="2" fill="${colors[j]}"><title>${esc(labels[j])}: ${esc(money(v, cur))}</title></rect>`;
    });
    s += `<text x="${padL + gw * i + gw / 2}" y="${H - 8}" text-anchor="middle" class="axis">${esc(r.label)}</text>`;
  });
  s += '</svg>';
  s += `<div class="legend">${keys.map((k, j) => `<span><i style="background:${colors[j]}"></i>${esc(labels[j])}</span>`).join('')}</div>`;
  return s;
}

export function lineChart(points, { cur, height = 200, zero = true } = {}) {
  if (!points.length) return '';
  const W = 560, H = height, padL = 54, padB = 26, padT = 12;
  const vals = points.map(p => p.value);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (zero) { min = Math.min(min, 0); max = Math.max(max, 0); }
  if (max === min) { max += 1; min -= 1; }
  const x = i => padL + (W - padL - 10) * (points.length === 1 ? 0.5 : i / (points.length - 1));
  const y = v => padT + (H - padT - padB) * (1 - (v - min) / (max - min));
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Line chart">`;
  for (let i = 0; i <= 3; i++) {
    const v = max - (max - min) * i / 3, yy = y(v);
    s += `<line x1="${padL}" x2="${W}" y1="${yy}" y2="${yy}" class="grid"/><text x="${padL - 8}" y="${yy + 4}" text-anchor="end" class="axis">${esc(short(v, cur))}</text>`;
  }
  if (min < 0) s += `<line x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="zero"/>`;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  s += `<path d="${path} L${x(points.length - 1)},${y(Math.max(min, 0))} L${x(0)},${y(Math.max(min, 0))}Z" class="area"/>`;
  s += `<path d="${path}" class="line"/>`;
  const every = Math.ceil(points.length / 8);
  points.forEach((p, i) => {
    s += `<circle cx="${x(i)}" cy="${y(p.value)}" r="3" class="${p.value < 0 ? 'dot neg' : 'dot'}"><title>${esc(p.label)}: ${esc(money(p.value, cur))}</title></circle>`;
    if (i % every === 0 || i === points.length - 1) s += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="axis">${esc(p.label)}</text>`;
  });
  return s + '</svg>';
}

export function progress(pctValue, { warn = 90, over = 100 } = {}) {
  const v = Math.max(0, Number(pctValue) || 0);
  const cls = v > over ? 'over' : v > warn ? 'warn' : '';
  return `<div class="progress ${cls}"><span style="width:${Math.min(100, v)}%"></span></div>`;
}

export function statusPill(s) {
  const map = { draft: 'Draft', awaiting: 'Awaiting payment', overdue: 'Overdue', paid: 'Paid', void: 'Void', reconciled: 'Reconciled', unreconciled: 'To reconcile',
    active: 'Active', quote: 'Quote', complete: 'Complete', 'on-hold': 'On hold', cancelled: 'Cancelled', confirmed: 'Confirmed', enquiry: 'Enquiry', filed: 'Filed', due: 'Due' };
  return `<span class="pill ${esc(s)}">${esc(map[s] || s)}</span>`;
}

export function empty(title, text, action = '') {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p>${action}</div>`;
}

export function download(name, content, type = 'text/csv') {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const csv = rows => rows.map(r => r.map(v => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(',')).join('\n');

// Date-range presets for reports
export function periodPresets(fyStartMonth = 1, today = todayISO()) {
  const [y, m] = today.split('-').map(Number);
  const p2 = n => String(n).padStart(2, '0');
  const last = (yy, mm) => new Date(yy, mm, 0).getDate();
  const q = Math.floor((m - 1) / 3);
  const fyY = m >= fyStartMonth ? y : y - 1;
  const fyEnd = (yy) => { const em = fyStartMonth === 1 ? 12 : fyStartMonth - 1; const ey = fyStartMonth === 1 ? yy : yy + 1; return `${ey}-${p2(em)}-${p2(last(ey, em))}`; };
  const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
  return {
    'this-month': { label: 'This month', from: `${y}-${p2(m)}-01`, to: `${y}-${p2(m)}-${p2(last(y, m))}` },
    'last-month': { label: 'Last month', from: `${py}-${p2(pm)}-01`, to: `${py}-${p2(pm)}-${p2(last(py, pm))}` },
    'this-quarter': { label: 'This quarter', from: `${y}-${p2(q * 3 + 1)}-01`, to: `${y}-${p2(q * 3 + 3)}-${p2(last(y, q * 3 + 3))}` },
    'this-fy': { label: 'This financial year', from: `${fyY}-${p2(fyStartMonth)}-01`, to: fyEnd(fyY) },
    'last-fy': { label: 'Last financial year', from: `${fyY - 1}-${p2(fyStartMonth)}-01`, to: fyEnd(fyY - 1) },
    'ytd': { label: 'Financial year to date', from: `${fyY}-${p2(fyStartMonth)}-01`, to: today },
  };
}

export function periodPicker(state, fyStartMonth) {
  const presets = periodPresets(fyStartMonth);
  return `<div class="period">
    <select data-period>${Object.entries(presets).map(([k, p]) => `<option value="${k}"${state.preset === k ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}<option value="custom"${state.preset === 'custom' ? ' selected' : ''}>Custom dates</option></select>
    <input type="date" data-from value="${esc(state.from)}"> <span class="muted">to</span> <input type="date" data-to value="${esc(state.to)}">
  </div>`;
}

// Several series on one chart: series = [{ name, color, dashed, values: [n|null] }], labels = [..]
export function multiLineChart(labels, series, { cur, height = 220 } = {}) {
  if (!labels.length) return '';
  const W = 560, H = height, padL = 58, padB = 26, padT = 12;
  const all = series.flatMap(s => s.values.filter(v => v != null));
  let min = Math.min(0, ...all), max = Math.max(0, ...all);
  if (max === min) { max += 1; min -= 1; }
  const x = i => padL + (W - padL - 10) * (labels.length === 1 ? 0.5 : i / (labels.length - 1));
  const y = v => padT + (H - padT - padB) * (1 - (v - min) / (max - min));
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(series.map(x => x.name).join(' vs '))}">`;
  for (let i = 0; i <= 3; i++) { const v = max - (max - min) * i / 3, yy = y(v); s += `<line x1="${padL}" x2="${W}" y1="${yy}" y2="${yy}" class="grid"/><text x="${padL - 8}" y="${yy + 4}" text-anchor="end" class="axis">${esc(short(v, cur))}</text>`; }
  if (min < 0) s += `<line x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="zero"/>`;
  for (const se of series) {
    let d = '', pen = false;
    se.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
    s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="2.2" ${se.dashed ? 'stroke-dasharray="5 4"' : ''}/>`;
    se.values.forEach((v, i) => { if (v != null) s += `<circle cx="${x(i)}" cy="${y(v)}" r="2.6" fill="${se.color}"><title>${esc(se.name)} · ${esc(labels[i])}: ${esc(money(v, cur))}</title></circle>`; });
  }
  const every = Math.ceil(labels.length / 9);
  labels.forEach((l, i) => { if (i % every === 0 || i === labels.length - 1) s += `<text x="${x(i)}" y="${H - 8}" text-anchor="${i === labels.length - 1 ? 'end' : 'middle'}" class="axis">${esc(l)}</text>`; });
  s += '</svg>';
  return s + `<div class="legend">${series.map(se => `<span><i style="background:${se.color}"></i>${esc(se.name)}</span>`).join('')}</div>`;
}
