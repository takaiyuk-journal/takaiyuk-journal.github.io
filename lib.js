// Pure helpers (no DOM): parsing the Apple Journal export and reading ZIP files.
// Runs in the browser and in Node (`node --test 'tests/*.test.js'`).

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
export const unescapeHtml = s =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
export const escapeHtml = s =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' })[c]);
const stripTags = s => s.replace(/<[^>]+>/g, ' ');

export function tagsOf(bodyHtml) {
  const text = unescapeHtml(stripTags(bodyHtml));
  return [...new Set([...text.matchAll(/(?<!\S)#([^\s#]+)/g)].map(m => m[1]))];
}

// The file name date is UTC; the page header ("2026年8月9日 日曜日") is in the exporting device's local time.
export function entryDate(frag, fallback) {
  const m = frag.match(/class=["']pageHeader["']>\s*(\d{4})年(\d{1,2})月(\d{1,2})日/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : fallback;
}

export function extractCss(src) {
  return src.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? null;
}

const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };

/** One exported entry HTML -> { date, title, tags, html, refs }. `../Resources/X` becomes `data-res-<attr>="X"`. */
export function parseEntry(src, fileName) {
  const start = src.indexOf("<div class='pageContainer'>");
  if (start < 0) return null;
  const end = src.lastIndexOf('</body>');
  const refs = new Set();
  const frag = src
    .slice(start, end > start ? end : undefined)
    .replace(/(\s)(src|href|poster)=(["'])\.\.\/Resources\/([^"']+)\3/g, (_, sp, attr, q, name) => {
      const n = safeDecode(name);
      refs.add(n);
      return `${sp}data-res-${attr}=${q}${escapeHtml(n)}${q}`;
    })
    .replaceAll('<img ', '<img loading="lazy" ');
  const title = frag.match(/<div class='title'>([\s\S]*?)<\/div>/);
  const b = frag.indexOf("class='bodyText'>");
  const body = b < 0 ? frag : frag.slice(b + "class='bodyText'>".length);
  const stem = fileName.replace(/^.*\//, '').replace(/\.html?$/i, '');
  return {
    date: entryDate(frag, stem.slice(0, 10)),
    title: title ? unescapeHtml(title[1].replace(/<[^>]+>/g, '')) : stem,
    tags: tagsOf(body),
    html: frag,
    refs: [...refs],
  };
}

const dayNum = title => Number(title.match(/^Day (\d+)/)?.[1] ?? 0);
/** Newest first; same day -> larger "Day N" first. */
export const compareEntries = (a, b) => b.date.localeCompare(a.date) || dayNum(b.title) - dayNum(a.title);

/** Just enough Markdown for monthly summaries: #, ##, - lists, **bold**. */
export function mdToHtml(text) {
  const out = [];
  let inList = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = escapeHtml(raw.trim()).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    if (inList && !line.startsWith('- ')) { out.push('</ul>'); inList = false; }
    if (line.startsWith('## ')) out.push(`<h3>${line.slice(3)}</h3>`);
    else if (line.startsWith('# ')) out.push(`<h2>${line.slice(2)}</h2>`);
    else if (line.startsWith('- ')) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${line.slice(2)}</li>`);
    } else if (line) out.push(`<p>${line}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}

// ---------- files ----------
export const normPath = p => p.normalize('NFC').replaceAll('\\', '/');
export const isJunk = p => /(^|\/)(__MACOSX\/|\._|\.DS_Store$)/.test(p);
export const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i;

/** Export saves HEIC under .jpeg/.png names; sniff the real type from the header. */
export function sniffType(head, name) {
  const b = head instanceof Uint8Array ? head : new Uint8Array(head);
  const s = (i, n) => String.fromCharCode(...b.subarray(i, i + n));
  if (s(4, 4) === 'ftyp') {
    const brand = s(8, 4);
    if (/^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(brand)) return 'image/heic';
    if (/^avi[fs]$/.test(brand)) return 'image/avif';
    if (/^(qt {2}|M4V |isom|mp4\d)$/.test(brand)) return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
    if (/^M4A /.test(brand)) return 'audio/mp4';
  }
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (s(0, 4) === '\x89PNG') return 'image/png';
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return 'image/webp';
  if (s(0, 3) === 'GIF') return 'image/gif';
  const ext = name.split('.').pop().toLowerCase();
  return { mov: 'video/quicktime', mp4: 'video/mp4', m4a: 'audio/mp4', mp3: 'audio/mpeg', pdf: 'application/pdf' }[ext] ?? '';
}

// ---------- ZIP (read-only; stored / deflate, zip64) ----------
const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);
const u64 = (v, o) => u32(v, o) + u32(v, o + 4) * 2 ** 32;
const view = async blob => new DataView(await blob.arrayBuffer());

/** List the files in a ZIP Blob without reading it all into memory. Returns [{ path, size, blob() }]. */
export async function readZip(zip) {
  const tailLen = Math.min(zip.size, 22 + 0xffff);
  const tail = await view(zip.slice(zip.size - tailLen));
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('ZIP ファイルとして読み込めませんでした');
  let count = u16(tail, eocd + 10), cdSize = u32(tail, eocd + 12), cdOff = u32(tail, eocd + 16);
  if (cdOff === 0xffffffff || count === 0xffff) {
    const loc = eocd - 20;
    if (loc < 0 || u32(tail, loc) !== 0x07064b50) throw new Error('ZIP64 の終端レコードが見つかりません');
    const z = await view(zip.slice(u64(tail, loc + 8), u64(tail, loc + 8) + 56));
    count = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48);
  }
  const cd = await view(zip.slice(cdOff, cdOff + cdSize));
  const dec = new TextDecoder();
  const files = [];
  for (let p = 0, n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (u32(cd, p) !== 0x02014b50) throw new Error('ZIP の中央ディレクトリが壊れています');
    const method = u16(cd, p + 10), nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
    let comp = u32(cd, p + 20), size = u32(cd, p + 24), off = u32(cd, p + 42);
    const path = normPath(dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen)));
    for (let e = p + 46 + nameLen; e + 4 <= p + 46 + nameLen + extraLen;) {  // zip64 extra field
      const id = u16(cd, e), len = u16(cd, e + 2);
      if (id === 1) {
        let q = e + 4;
        if (size === 0xffffffff) { size = u64(cd, q); q += 8; }
        if (comp === 0xffffffff) { comp = u64(cd, q); q += 8; }
        if (off === 0xffffffff) off = u64(cd, q);
      }
      e += 4 + len;
    }
    p += 46 + nameLen + extraLen + commentLen;
    if (path.endsWith('/') || isJunk(path)) continue;
    files.push({
      path,
      size,
      async blob() {
        const lh = await view(zip.slice(off, off + 30));
        if (u32(lh, 0) !== 0x04034b50) throw new Error(`ZIP のローカルヘッダが壊れています: ${path}`);
        const start = off + 30 + u16(lh, 26) + u16(lh, 28);
        const data = zip.slice(start, start + comp);
        if (method === 0) return data;
        if (method !== 8) throw new Error(`未対応の圧縮形式です (${method}): ${path}`);
        return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      },
    });
  }
  return files;
}
