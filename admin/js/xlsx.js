// Minimal .xlsx reader (no library): unzips with the built-in
// DecompressionStream and reads cell values, cached results and formulas.
// Works in modern browsers and in Node 18+.

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not an .xlsx file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    const lstart = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    files[name] = { method, data: u8.subarray(lstart, lstart + csize) };
    p += 46 + nlen + elen + clen;
  }
  return {
    async text(name) {
      const f = files[name]; if (!f) return null;
      const raw = f.method === 0 ? f.data : await inflateRaw(f.data);
      return dec.decode(raw);
    },
    names: Object.keys(files),
  };
}

const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&');
const attr = (tag, a) => { const m = tag.match(new RegExp(`\\b${a}="([^"]*)"`)); return m ? unxml(m[1]) : null; };

// Returns { sheets: { [name]: { [A1]: { v, f } } }, names: [...] }
export async function readXlsx(buf) {
  const z = await unzip(buf);
  const wb = await z.text('xl/workbook.xml');
  if (!wb) throw new Error('Not an Excel workbook');
  const rels = (await z.text('xl/_rels/workbook.xml.rels')) || '';
  const relMap = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) relMap[attr(m[0], 'Id')] = attr(m[0], 'Target');
  const shared = [];
  const ss = await z.text('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
  const sheets = {}, names = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const name = attr(m[0], 'name'), rid = attr(m[0], 'r:id');
    let target = relMap[rid] || ''; target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
    const xml = await z.text('xl/' + target);
    if (!xml) continue;
    const cells = {};
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const head = c[1], body = c[2] || '';
      const ref = attr(head, 'r'), t = attr(head, 't');
      const vm = body.match(/<v>([\s\S]*?)<\/v>/), fm = body.match(/<f[^>]*>([\s\S]*?)<\/f>/);
      let v = vm ? unxml(vm[1]) : null;
      if (t === 's' && v != null) v = shared[Number(v)];
      else if (t === 'inlineStr') v = unxml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
      else if (t === 'b') v = v === '1';
      else if (t !== 'str' && t !== 'e' && v != null && v !== '' && !isNaN(Number(v))) v = Number(v);
      cells[ref] = { v, f: fm ? unxml(fm[1]) : null };
    }
    sheets[name] = cells; names.push(name);
  }
  return { sheets, names };
}

// Excel serial date → yyyy-mm-dd
export function excelDate(n) {
  if (typeof n !== 'number') return null;
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400000));
  return d.toISOString().slice(0, 10);
}
export const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
