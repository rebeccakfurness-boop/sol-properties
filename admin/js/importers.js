// Bank statement importers: CSV (any bank, with column mapping), OFX/QFX and QIF.
// Output rows: { date: 'yyyy-mm-dd', description, reference, amount (+in / −out), balance? }

export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  // Detect the delimiter from the first lines (statements often start with a title line)
  const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  for (const line of s.split(/\r?\n/).slice(0, 12)) {
    let inq = false;
    for (const ch of line) { if (ch === '"') inq = !inq; else if (!inq && ch in counts) counts[ch]++; }
  }
  const best = Object.entries(counts).sort((x, y) => y[1] - x[1])[0];
  const delim = best[1] ? best[0] : ',';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(x => x.trim() !== '')) rows.push(row.map(x => x.trim()));
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(x => x.trim() !== '')) rows.push(row.map(x => x.trim()));
  return rows;
}

// "1.234.567,89" / "1,234,567.89" / "(1,234.00)" / "-50" / "IDR 50.000" / "50.00 CR"
export function parseAmount(v, decimal = 'auto') {
  if (v === undefined || v === null) return NaN;
  let s = String(v).trim();
  if (!s) return NaN;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/\bDR\b|\bD$/i.test(s)) neg = true;
  if (/-\s*$/.test(s)) neg = true;
  s = s.replace(/\b(CR|DR|C|D)\b\.?$/i, '').replace(/[A-Za-z$€£¥\s]/g, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  s = s.replace(/-$/, '').replace(/^\+/, '');
  let dec = decimal;
  if (dec === 'auto') {
    const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
    if (lc > -1 && ld > -1) dec = lc > ld ? ',' : '.';
    else if (ld > -1) dec = /^\d{1,3}(\.\d{3})+$/.test(s) ? ',' : '.';
    else if (lc > -1) dec = /^\d{1,3}(,\d{3})+$/.test(s) ? '.' : ',';
    else dec = '.';
  }
  s = dec === ',' ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = parseFloat(s);
  if (isNaN(n)) return NaN;
  return neg ? -n : n;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 };
const p2 = n => String(n).padStart(2, '0');
const valid = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1900 && y < 2200;

// format: 'auto' | 'dmy' | 'mdy' | 'ymd'
export function parseDate(v, format = 'auto') {
  if (!v) return null;
  let s = String(v).trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?.*$/, '');
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) { const [y, mo, d] = [+m[1], +m[2], +m[3]]; return valid(y, mo, d) ? `${y}-${p2(mo)}-${p2(d)}` : null; }
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})/))) { const [y, mo, d] = [+m[1], +m[2], +m[3]]; return valid(y, mo, d) ? `${y}-${p2(mo)}-${p2(d)}` : null; }
  if ((m = s.match(/^(\d{1,2})[\s\-/.]([A-Za-z]{3,})[\s\-/.,]*(\d{2,4})$/))) {
    const mo = MONTHS[m[2].slice(0, 3).toLowerCase()]; let y = +m[3]; if (y < 100) y += 2000;
    return mo && valid(y, mo, +m[1]) ? `${y}-${p2(mo)}-${p2(+m[1])}` : null;
  }
  if ((m = s.match(/^([A-Za-z]{3,})[\s\-/.]+(\d{1,2}),?[\s\-/.]+(\d{2,4})$/))) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()]; let y = +m[3]; if (y < 100) y += 2000;
    return mo && valid(y, mo, +m[2]) ? `${y}-${p2(mo)}-${p2(+m[2])}` : null;
  }
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) {
    let a = +m[1], b = +m[2], y = +m[3]; if (y < 100) y += 2000;
    let d, mo;
    if (format === 'mdy') { mo = a; d = b; }
    else if (format === 'dmy' || format === 'auto') { d = a; mo = b; if (format === 'auto' && mo > 12 && d <= 12) { mo = a; d = b; } }
    else return null;
    return valid(y, mo, d) ? `${y}-${p2(mo)}-${p2(d)}` : null;
  }
  return null;
}

// Guess which date format a column uses by looking for values > 12.
export function guessDateFormat(values) {
  let dmy = 0, mdy = 0;
  for (const v of values) {
    const m = String(v).trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (!m) continue;
    if (+m[1] > 12) dmy++;
    if (+m[2] > 12) mdy++;
  }
  return mdy > dmy ? 'mdy' : 'dmy';
}

const HINTS = {
  date: /^(transaction |trans\.? |posting |value |txn )?date|tanggal|tgl/i,
  description: /desc|details|narrative|particular|memo|keterangan|uraian|transaction$|payee|name|remark/i,
  reference: /ref|cheque|check|no\.?$|code|berita/i,
  amount: /^(amount|value|nilai|jumlah|mutasi|transaction amount|amt)/i,
  debit: /debit|debet|withdraw|paid out|money out|out$|keluar|^dr$|^db$/i,
  credit: /credit|kredit|deposit|paid in|money in|in$|masuk|^cr$/i,
  balance: /balance|saldo/i,
};

// Find the header row and suggest a column mapping.
export function suggestMapping(rows) {
  let headerIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const r = rows[i].map(x => x.toLowerCase());
    if (r.some(x => HINTS.date.test(x)) && r.some(x => HINTS.amount.test(x) || HINTS.debit.test(x) || HINTS.credit.test(x))) { headerIdx = i; break; }
  }
  const header = rows[headerIdx] || [];
  const map = { date: -1, description: -1, reference: -1, amount: -1, debit: -1, credit: -1, balance: -1 };
  header.forEach((h, i) => {
    const x = h.toLowerCase();
    if (map.date < 0 && HINTS.date.test(x)) return void (map.date = i);
    if (map.balance < 0 && HINTS.balance.test(x)) return void (map.balance = i);
    if (map.debit < 0 && HINTS.debit.test(x)) return void (map.debit = i);
    if (map.credit < 0 && HINTS.credit.test(x)) return void (map.credit = i);
    if (map.amount < 0 && HINTS.amount.test(x)) return void (map.amount = i);
    if (map.reference < 0 && HINTS.reference.test(x) && !HINTS.description.test(x)) return void (map.reference = i);
    if (map.description < 0 && HINTS.description.test(x)) return void (map.description = i);
  });
  // No header found: guess from the data shape
  if (map.date < 0) {
    const sample = rows[headerIdx] || [];
    sample.forEach((v, i) => {
      if (map.date < 0 && parseDate(v)) map.date = i;
      else if (map.amount < 0 && !isNaN(parseAmount(v)) && /\d/.test(v) && i !== map.date) map.amount = i;
      else if (map.description < 0 && /[A-Za-z]/.test(v)) map.description = i;
    });
    return { headerIdx: -1, header: sample.map((_, i) => `Column ${i + 1}`), map };
  }
  return { headerIdx, header, map };
}

// Turn CSV rows into statement lines using a mapping.
export function rowsFromCSV(rows, { headerIdx, map, dateFormat = 'auto', decimal = 'auto', invert = false }) {
  const out = [], errors = [];
  const body = rows.slice(headerIdx + 1);
  const fmt = dateFormat === 'auto' ? guessDateFormat(body.map(r => r[map.date])) : dateFormat;
  body.forEach((r, i) => {
    const date = parseDate(r[map.date], fmt);
    let amount;
    if (map.amount >= 0) amount = parseAmount(r[map.amount], decimal);
    else {
      const d = map.debit >= 0 ? parseAmount(r[map.debit], decimal) : NaN;
      const c = map.credit >= 0 ? parseAmount(r[map.credit], decimal) : NaN;
      amount = (isNaN(c) ? 0 : Math.abs(c)) - (isNaN(d) ? 0 : Math.abs(d));
      if (isNaN(d) && isNaN(c)) amount = NaN;
    }
    if (!date || isNaN(amount)) { if (r.some(x => x)) errors.push({ line: headerIdx + 2 + i, row: r }); return; }
    if (invert) amount = -amount;
    const desc = [map.description, ...(map.extraDescription || [])].filter(x => x >= 0).map(k => r[k]).filter(Boolean).join(' — ');
    out.push({
      date,
      description: desc || '(no description)',
      reference: map.reference >= 0 ? r[map.reference] || '' : '',
      amount: Math.round(amount * 100) / 100,
      balance: map.balance >= 0 ? parseAmount(r[map.balance], decimal) : undefined,
    });
  });
  return { rows: out, errors };
}

export function parseOFX(text) {
  const out = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const tag = (b, t) => { const m = b.match(new RegExp(`<${t}>([^<\\r\\n]*)`, 'i')); return m ? m[1].trim() : ''; };
  for (const b of blocks) {
    const body = b.split(/<\/STMTTRN>/i)[0];
    const date = parseDate(tag(body, 'DTPOSTED').slice(0, 8));
    const amount = parseFloat(tag(body, 'TRNAMT').replace(',', '.'));
    if (!date || isNaN(amount)) continue;
    const name = tag(body, 'NAME'), memo = tag(body, 'MEMO');
    out.push({
      date, amount: Math.round(amount * 100) / 100,
      description: decodeEntities([name, memo && memo !== name ? memo : ''].filter(Boolean).join(' — ')) || '(no description)',
      reference: tag(body, 'CHECKNUM') || tag(body, 'REFNUM') || '',
      fitid: tag(body, 'FITID'),
    });
  }
  const bal = text.match(/<LEDGERBAL>[\s\S]*?<BALAMT>([^<\r\n]+)/i);
  return { rows: out, closingBalance: bal ? parseFloat(bal[1]) : undefined, currency: (text.match(/<CURDEF>([A-Z]{3})/i) || [])[1] };
}

export function parseQIF(text) {
  const out = [];
  let cur = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    const k = line[0], v = line.slice(1).trim();
    if (k === '^') {
      if (cur.date && !isNaN(cur.amount)) out.push({ date: cur.date, amount: Math.round(cur.amount * 100) / 100, description: [cur.payee, cur.memo].filter(Boolean).join(' — ') || '(no description)', reference: cur.ref || '' });
      cur = {};
    } else if (k === 'D') cur.date = parseDate(v.replace(/'/g, '/').replace(/\s/g, ''), 'auto');
    else if (k === 'T' || k === 'U') cur.amount = parseAmount(v);
    else if (k === 'P') cur.payee = v;
    else if (k === 'M') cur.memo = v;
    else if (k === 'N') cur.ref = v;
  }
  return { rows: out };
}

function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
}

export function detectFormat(name, text) {
  const n = (name || '').toLowerCase();
  if (n.endsWith('.ofx') || n.endsWith('.qfx') || /<OFX>|OFXHEADER/i.test(text.slice(0, 2000))) return 'ofx';
  if (n.endsWith('.qif') || /^!Type:/im.test(text.slice(0, 200))) return 'qif';
  return 'csv';
}
