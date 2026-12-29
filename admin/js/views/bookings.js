// Serangan Sands Villa — bookings, occupancy and payouts.
import { app, P, cur, commit, rerender, go } from '../state.js';
import * as L from '../ledger.js';
import { esc, money, fdate, fmonth, modal, confirmBox, toast, options, statusPill, pct, barChart, empty, download, csv } from '../ui.js';

const D = () => app.data;
const CHANNELS = ['Airbnb', 'Booking.com', 'Direct', 'Agoda', 'Expedia', 'Travel agent', 'Owner stay'];

export default {
  title: 'Bookings',
  render() {
    const d = D(), c = cur(), today = L.todayISO();
    const ui = app.ui.bk = app.ui.bk || { month: L.monthStart(today), tab: 'upcoming' };
    const mStart = ui.month, mEnd = L.monthEnd(mStart);
    const s = L.villaStats(d, mStart, mEnd);
    const ytd = L.villaStats(d, L.fyStart(today, d.settings.fyStartMonth), today);
    const months = []; for (let i = -5; i <= 6; i++) { const m = L.addMonths(L.monthStart(today), i); const st = L.villaStats(d, m, L.monthEnd(m)); months.push({ label: fmonth(m), occ: st.occupancy, rev: st.revenue }); }
    let list = [...d.bookings];
    if (ui.tab === 'upcoming') list = list.filter(b => b.checkOut >= today && b.status !== 'cancelled').sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    else if (ui.tab === 'unpaid') list = list.filter(b => b.status === 'confirmed' && !b.paid && !b.invoiceId).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    else list.sort((a, b) => b.checkIn.localeCompare(a.checkIn));
    return `
      <div class="page-head"><div><h1>Bookings & occupancy</h1><p class="muted">Track stays from every channel, villa performance and expected payouts.</p></div>
        <div class="actions"><button class="btn ghost" data-act="export">Export CSV</button><button class="btn" data-act="units">Villas / units</button><button class="btn primary" data-act="add">New booking</button></div></div>
      <div class="toolbar"><button class="btn small ghost" data-act="month" data-d="-1">‹</button><b>${fmonth(mStart).replace(' ', ' 20')}</b><button class="btn small ghost" data-act="month" data-d="1">›</button></div>
      <div class="kpis">
        <div class="kpi"><small>Occupancy</small><b>${pct(s.occupancy)}</b><span>${s.nights} of ${s.available} nights</span></div>
        <div class="kpi"><small>Average nightly rate (ADR)</small><b>${money(s.adr, c)}</b></div>
        <div class="kpi"><small>RevPAR</small><b>${money(s.revpar, c)}</b><span>revenue per available night</span></div>
        <div class="kpi"><small>Room revenue</small><b>${money(s.revenue, c)}</b><span>Year to date ${money(ytd.revenue, c)} · ${pct(ytd.occupancy)}</span></div>
      </div>
      <div class="grid2">
        <section class="card"><h2>Calendar · ${fmonth(mStart)}</h2>${calendar(d, mStart)}</section>
        <section class="card"><h2>By channel · ${fmonth(mStart)}</h2>
          ${Object.keys(s.channels).length ? `<table class="t compact"><thead><tr><th>Channel</th><th class="num">Bookings</th><th class="num">Nights</th><th class="num">Revenue</th></tr></thead><tbody>${Object.entries(s.channels).sort((a, b) => b[1].revenue - a[1].revenue).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.bookings}</td><td class="num">${v.nights}</td><td class="num">${money(v.revenue, c)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No stays this month.</p>'}
          <h4>Occupancy trend</h4>${barChart(months.map(m => ({ label: m.label.split(' ')[0], in: m.occ })), { keys: ['in'], labels: ['Occupancy %'], colors: ['#4e5236'], cur: '', height: 150 }).replace(/>\$?(\d+)(\.\d)?<\/text>/g, '>$1%</text>')}
        </section>
      </div>
      <div class="toolbar"><div class="tabs">${[['upcoming', 'Upcoming & current'], ['unpaid', 'Awaiting payout'], ['all', 'All']].map(([k, v]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="tab" data-t="${k}">${v}</button>`).join('')}</div></div>
      ${list.length ? `<div class="card flush"><table class="t"><thead><tr><th>Guest</th><th>Channel</th><th>Stay</th><th class="num">Nights</th><th class="num">Gross</th><th class="num">Commission</th><th class="num">Payout</th><th>Payout due</th><th>Status</th></tr></thead><tbody>
        ${list.slice(0, 200).map(b => `<tr class="click ${b.status === 'cancelled' ? 'dim' : ''}" data-act="edit" data-id="${b.id}"><td><b>${esc(b.guest || 'Guest')}</b>${(d.units.length > 1) ? `<br><small class="muted">${esc(L.byId(d.units, b.unitId)?.name || '')}</small>` : ''}</td><td>${esc(b.channel)}</td><td class="nowrap">${fdate(b.checkIn)} → ${fdate(b.checkOut)}</td><td class="num">${L.bookingNights(b)}</td>
          <td class="num">${money(b.gross, c)}</td><td class="num">${b.commission ? money(b.commission, c) : ''}</td><td class="num">${money(L.bookingPayout(b), c)}</td><td class="nowrap">${fdate(b.payoutDate)}</td>
          <td>${statusPill(b.status)} ${b.status === 'confirmed' ? (b.paid ? '<span class="pill paid">Paid</span>' : b.invoiceId ? '<span class="pill awaiting">Invoiced</span>' : '') : ''}</td></tr>`).join('')}</tbody></table></div>`
        : empty('No bookings here', 'Add bookings from Airbnb, Booking.com or direct enquiries.', '<button class="btn primary" data-act="add">New booking</button>')}
      <p class="muted small">How bookings reach the accounts: when a payout lands in the bank, reconcile it to <b>Accommodation Income</b> and tag the booking (or create an invoice from the booking and match the payout to it). Unpaid confirmed bookings appear in the cash flow forecast on their payout date.</p>`;
  },
  actions: {
    add: () => bookingModal(), edit: el => bookingModal(L.byId(D().bookings, el.dataset.id)),
    tab: el => { app.ui.bk.tab = el.dataset.t; rerender(); },
    month: el => { app.ui.bk.month = L.addMonths(app.ui.bk.month, Number(el.dataset.d)); rerender(); },
    day: el => bookingModal(null, el.dataset.date),
    units: () => unitsModal(),
    export: () => {
      const d = D();
      download('bookings.csv', csv([['Guest', 'Email', 'Channel', 'Unit', 'Check-in', 'Check-out', 'Nights', 'Gross', 'Cleaning fee', 'Commission', 'Payout', 'Payout date', 'Status', 'Paid'],
        ...d.bookings.map(b => [b.guest, b.email, b.channel, L.byId(d.units, b.unitId)?.name, b.checkIn, b.checkOut, L.bookingNights(b), b.gross, b.cleaningFee, b.commission, L.bookingPayout(b), b.payoutDate, b.status, b.paid ? 'yes' : 'no'])]));
    },
  },
};

function calendar(d, mStart) {
  const first = L.parseISO(mStart), days = L.daysBetween(mStart, L.monthEnd(mStart)) + 1;
  const lead = (first.getDay() + 6) % 7; // Monday first
  const occ = {};
  for (const b of d.bookings) {
    if (b.status === 'cancelled') continue;
    for (let x = b.checkIn; x < b.checkOut; x = L.addDays(x, 1)) (occ[x] = occ[x] || []).push(b);
  }
  const units = Math.max(1, d.units.length);
  let h = '<div class="cal"><b>Mon</b><b>Tue</b><b>Wed</b><b>Thu</b><b>Fri</b><b>Sat</b><b>Sun</b>';
  for (let i = 0; i < lead; i++) h += '<span></span>';
  for (let i = 1; i <= days; i++) {
    const date = `${mStart.slice(0, 8)}${String(i).padStart(2, '0')}`;
    const bs = occ[date] || [];
    const full = bs.filter(b => b.status === 'confirmed').length >= units;
    const cls = bs.length ? (bs.some(b => b.status === 'enquiry') && !full ? 'hold' : full ? 'full' : 'part') : '';
    h += `<button class="day ${cls} ${date === L.todayISO() ? 'today' : ''}" data-act="${bs.length ? 'edit' : 'day'}" data-id="${bs[0]?.id || ''}" data-date="${date}" title="${esc(bs.map(b => b.guest || 'Guest').join(', '))}">${i}${bs.some(b => b.checkIn === date) ? '<i></i>' : ''}</button>`;
  }
  return h + '</div><div class="legend"><span><i style="background:#4e5236"></i>Booked</span><span><i style="background:#c9b99b"></i>Enquiry / partly booked</span><span><i style="background:#fff;border:1px solid #c9b99b"></i>Available</span></div>';
}

function bookingModal(b, date) {
  const d = D(), c = cur();
  const start = b?.checkIn || date || L.todayISO();
  modal({
    title: b ? 'Edit booking' : 'New booking', wide: true,
    body: `<div class="form-grid four">
      <label class="span2">Guest name<input name="guest" required value="${esc(b?.guest || '')}"></label>
      <label>Email<input type="email" name="email" value="${esc(b?.email || '')}"></label>
      <label>Phone<input name="phone" value="${esc(b?.phone || '')}"></label>
      <label>Channel<select name="channel">${options(CHANNELS.map(x => ({ id: x, name: x })), b?.channel || 'Airbnb')}</select></label>
      <label>Villa / unit<select name="unitId">${options(d.units, b?.unitId || d.units[0]?.id)}</select></label>
      <label>Status<select name="status">${options([{ id: 'confirmed', name: 'Confirmed' }, { id: 'enquiry', name: 'Enquiry / hold' }, { id: 'cancelled', name: 'Cancelled' }], b?.status || 'confirmed')}</select></label>
      <label>Guests<input type="number" min="1" name="guests" value="${esc(b?.guests ?? 2)}"></label>
      <label>Check-in<input type="date" name="checkIn" required value="${esc(start)}"></label>
      <label>Check-out<input type="date" name="checkOut" required value="${esc(b?.checkOut || L.addDays(start, 3))}"></label>
      <label>Accommodation total (${esc(c)})<input type="number" step="0.01" name="gross" value="${esc(b?.gross ?? '')}" placeholder="all nights"></label>
      <label>Cleaning fee<input type="number" step="0.01" name="cleaningFee" value="${esc(b?.cleaningFee ?? '')}"></label>
      <label>Channel commission / fees<input type="number" step="0.01" name="commission" value="${esc(b?.commission ?? '')}"></label>
      <label>Payout date<input type="date" name="payoutDate" value="${esc(b?.payoutDate || L.addDays(start, 1))}"></label>
      <label class="check"><input type="checkbox" name="paid" ${b?.paid ? 'checked' : ''}> Payout received</label>
      <span></span>
      <label class="span4">Notes<textarea name="notes" rows="2">${esc(b?.notes || '')}</textarea></label>
    </div><p class="muted small" id="bk-calc"></p>`,
    danger: b ? 'Delete' : null,
    onDanger: async () => { if (!await confirmBox('Delete this booking?', { danger: true, ok: 'Delete' })) return false; commit(dd => { dd.bookings = dd.bookings.filter(x => x.id !== b.id); }, 'Deleted'); },
    onMount: form => {
      const calc = () => {
        const v = Object.fromEntries(new FormData(form));
        const n = v.checkIn && v.checkOut ? L.daysBetween(v.checkIn, v.checkOut) : 0;
        const payout = (Number(v.gross) || 0) + (Number(v.cleaningFee) || 0) - (Number(v.commission) || 0);
        form.querySelector('#bk-calc').textContent = `${n} night${n === 1 ? '' : 's'} · ${n && v.gross ? money(Number(v.gross) / n, c) + ' per night · ' : ''}expected payout ${money(payout, c)}`;
        const clash = d.bookings.find(x => x.id !== b?.id && x.status !== 'cancelled' && x.unitId === v.unitId && x.checkIn < v.checkOut && x.checkOut > v.checkIn);
        if (clash) form.querySelector('#bk-calc').textContent += ` · ⚠ overlaps ${clash.guest || 'another booking'} (${fdate(clash.checkIn)}–${fdate(clash.checkOut)})`;
      };
      form.addEventListener('input', calc); calc();
      const payout = form.querySelector('[name=payoutDate]');
      payout.addEventListener('input', () => { payout.dataset.touched = '1'; });
      form.querySelector('[name=checkIn]').addEventListener('change', e => {
        const out = form.querySelector('[name=checkOut]');
        if (e.target.value && (!out.value || out.value <= e.target.value)) out.value = L.addDays(e.target.value, 3);
        if (!b && !payout.dataset.touched && e.target.value) payout.value = L.addDays(e.target.value, 1);
        calc();
      });
      if (b?.status === 'confirmed' && !b.invoiceId && !b.paid) {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn'; btn.textContent = 'Create invoice';
        btn.onclick = () => invoiceFromBooking(b);
        form.querySelector('footer .grow').after(btn);
      } else if (b?.invoiceId) {
        const a = document.createElement('a'); a.className = 'btn ghost'; a.textContent = 'View invoice'; a.href = `#/${app.dash}/invoice/${b.invoiceId}`;
        form.querySelector('footer .grow').after(a);
      }
    },
    onSubmit: v => {
      if (v.checkOut <= v.checkIn) { toast('Check-out must be after check-in', 'warn'); return false; }
      commit(dd => {
        const o = { guest: v.guest, email: v.email, phone: v.phone, channel: v.channel, unitId: v.unitId, status: v.status, guests: Number(v.guests) || 1, checkIn: v.checkIn, checkOut: v.checkOut, gross: Number(v.gross) || 0, cleaningFee: Number(v.cleaningFee) || 0, commission: Number(v.commission) || 0, payoutDate: v.payoutDate, paid: !!v.paid, notes: v.notes };
        if (b) Object.assign(L.byId(dd.bookings, b.id), o); else dd.bookings.push({ id: L.uid(), ...o });
      }, 'Booking saved');
    },
  });
}

function invoiceFromBooking(b) {
  const d = D();
  const acc = code => d.accounts.find(a => a.code === code);
  let contact = d.contacts.find(x => x.name.toLowerCase() === (b.channel === 'Direct' ? (b.guest || '') : b.channel).toLowerCase());
  if (!contact) commit(dd => { contact = { id: L.uid(), name: b.channel === 'Direct' ? b.guest || 'Guest' : b.channel, type: 'customer', email: b.channel === 'Direct' ? b.email : '' }; dd.contacts.push(contact); });
  const n = L.bookingNights(b);
  const lines = [{ id: L.uid(), description: `Accommodation — ${b.guest} · ${fdate(b.checkIn)} to ${fdate(b.checkOut)} (${n} nights)`, qty: 1, unitPrice: b.gross, accountId: acc('200')?.id, taxRateId: 'none' }];
  if (b.cleaningFee) lines.push({ id: L.uid(), description: 'Cleaning fee', qty: 1, unitPrice: b.cleaningFee, accountId: acc('205')?.id, taxRateId: 'none' });
  if (b.commission) lines.push({ id: L.uid(), description: `${b.channel} commission`, qty: 1, unitPrice: -b.commission, accountId: acc('300')?.id, taxRateId: 'none' });
  app.ui.docKey = 'new-sale';
  app.ui.doc = { id: null, type: 'sale', number: `${d.settings.invoicePrefix}${d.settings.nextInvoiceNo}`, contactId: contact.id, date: b.checkIn, dueDate: b.payoutDate || b.checkIn, reference: `${b.channel} booking`, currency: d.settings.baseCurrency, fxRate: '', taxMode: 'inclusive', status: 'draft', notes: '', bookingId: b.id, lines, payments: [] };
  app.ui.docEdit = true;
  location.hash = `#/${app.dash}/invoice/new-sale`;
  toast('Check the tax rate on each line (PB1 is usually included in the price) and approve');
}

function unitsModal() {
  const d = D();
  const rows = [...d.units, { id: '', name: '' }, { id: '', name: '' }];
  modal({
    title: 'Villas / rentable units',
    body: `<p class="muted small">Occupancy is calculated across all units.</p><table class="t lines"><tbody>${rows.map((u, i) => `<tr><td><input name="n${i}" value="${esc(u.name)}" placeholder="Unit name"></td></tr>`).join('')}</tbody></table>`,
    onSubmit: v => {
      const out = [];
      rows.forEach((u, i) => { if (v[`n${i}`]) out.push({ ...u, id: u.id || L.uid(), name: v[`n${i}`] }); });
      const removed = d.units.filter(u => !out.some(o => o.id === u.id));
      if (removed.some(u => d.bookings.some(b => b.unitId === u.id))) { toast('A unit with bookings can\'t be removed', 'warn'); return false; }
      if (!out.length) { toast('Keep at least one unit', 'warn'); return false; }
      commit(dd => { dd.units = out; }, 'Saved');
    },
  });
}
