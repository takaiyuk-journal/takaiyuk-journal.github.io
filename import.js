// Import an Apple Journal export (folder, ZIP, or loose files) into IndexedDB. Nothing leaves the device.
import { IMAGE_EXT, compareEntries, extractCss, isJunk, mdToHtml, normPath, parseEntry, readZip, sniffType } from './lib.js';
import * as store from './store.js';

const THUMB_PX = 640;

/** Files from <input type=file> (ZIPs are expanded) -> [{ path, blob() }]. */
export async function fromFileList(fileList) {
  const out = [];
  for (const f of fileList) {
    const path = normPath(f.webkitRelativePath || f.name);
    if (isJunk(path)) continue;
    if (/\.zip$/i.test(f.name)) out.push(...(await readZip(f)));
    else out.push({ path, blob: async () => f });
  }
  return out;
}

/** Drag & drop (files and folders) -> File[] with webkitRelativePath-like paths. */
export async function fromDataTransfer(dt) {
  const entries = [...dt.items].map(it => it.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return fromFileList(dt.files);
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      const path = normPath(prefix + f.name);
      if (isJunk(path)) return;
      if (/\.zip$/i.test(f.name)) out.push(...(await readZip(f)));
      else out.push({ path, blob: async () => f });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (let batch; (batch = await new Promise((res, rej) => reader.readEntries(res, rej))).length;) {
        for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

async function thumbnail(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const s = Math.min(1, THUMB_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.72));
  } catch {
    return null;  // this browser cannot decode it (e.g. HEIC outside Safari)
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

const summariesOf = async files =>
  Promise.all(files.map(async f => ({ key: f.path.replace(/^.*\//, '').replace(/\.md$/i, ''), html: mdToHtml(await (await f.blob()).text()) })));
const mergeSummaries = (a, b) => [...new Map([...a, ...b].map(s => [s.key, s])).values()].sort((x, y) => x.key.localeCompare(y.key));

/**
 * Import files. With Entries/*.html: replace everything. With only *.md: add/replace monthly summaries.
 * onProgress(message, done, total)
 */
export async function importFiles(files, onProgress = () => {}) {
  const entryFiles = files.filter(f => /(^|\/)Entries\/[^/]+\.html?$/i.test(f.path));
  const mdFiles = files.filter(f => /\.md$/i.test(f.path));
  if (!entryFiles.length) {
    const meta = await store.loadMeta();
    if (!mdFiles.length) throw new Error('Entries/ 内の記事 (.html) が見つかりません。AppleJournalEntries フォルダか、その ZIP を選んでください。');
    if (!meta) throw new Error('先にジャーナルの書き出し（AppleJournalEntries）を読み込んでください。');
    meta.summaries = mergeSummaries(meta.summaries, await summariesOf(mdFiles));
    await store.saveMeta(meta);
    return { summaries: mdFiles.length };
  }

  const resources = new Map();
  for (const f of files) {
    const m = f.path.match(/(^|\/)Resources\/([^/]+)$/);
    if (m) resources.set(m[2], f);
  }

  let css = null;
  const entries = [];
  for (const [i, f] of entryFiles.entries()) {
    onProgress('記事を読み込み中', i, entryFiles.length);
    const src = await (await f.blob()).text();
    css ??= extractCss(src);
    const e = parseEntry(src, f.path);
    if (e) entries.push(e);
  }
  if (!entries.length) throw new Error('記事の形式を認識できませんでした（pageContainer が見つかりません）。');
  entries.sort(compareEntries);
  const summaries = await summariesOf(mdFiles);

  const refs = [...new Set(entries.flatMap(e => e.refs))].filter(n => resources.has(n));
  const missing = new Set(entries.flatMap(e => e.refs)).size - refs.length;
  await store.clearAll();
  let n = 0;
  onProgress('写真を取り込み中', 0, refs.length);
  await pool(refs, 3, async name => {
    let blob = await resources.get(name).blob();
    blob = new Blob([blob], { type: sniffType(await blob.slice(0, 16).arrayBuffer(), name) });
    const thumb = IMAGE_EXT.test(name) || blob.type.startsWith('image/') ? await thumbnail(blob) : null;
    await store.putFile(name, { blob, thumb });
    onProgress('写真を取り込み中', ++n, refs.length);
  });
  await store.saveMeta({ css: css ?? '', entries, summaries, importedAt: new Date().toISOString() });
  navigator.storage?.persist?.().catch(() => {});
  return { entries: entries.length, files: refs.length, missing, summaries: summaries.length };
}
