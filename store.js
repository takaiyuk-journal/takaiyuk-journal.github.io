// IndexedDB: everything stays in this browser on this device.
//   kv['journal'] = { css, entries: [{ date, title, tags, html, refs }], summaries: [{ key, html }], importedAt }
//   files[name]   = { blob, thumb }  (name = file name under Resources/)

const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const done = tx => new Promise((resolve, reject) => {
  tx.oncomplete = resolve;
  tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('IndexedDB への書き込みに失敗しました'));
});

let dbp;
function db() {
  dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('journal', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('files'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

export async function loadMeta() {
  const tx = (await db()).transaction('kv');
  return (await req(tx.objectStore('kv').get('journal'))) ?? null;
}

// Blobs are stored as is (kept on disk by the browser). Where IndexedDB cannot hold Blobs (e.g. Safari private
// browsing), they are stored as ArrayBuffers instead: { buf, type }.
const toBlob = v => v == null || v instanceof Blob ? v : new Blob([v.buf], { type: v.type });
const toBuf = async b => b == null ? b : { buf: await b.arrayBuffer(), type: b.type };

export async function loadFiles() {
  const store = (await db()).transaction('files').objectStore('files');
  const [keys, values] = await Promise.all([req(store.getAllKeys()), req(store.getAll())]);
  return new Map(keys.map((k, i) => [k, { blob: toBlob(values[i].blob), thumb: toBlob(values[i].thumb) }]));
}

export async function clearAll() {
  const tx = (await db()).transaction(['kv', 'files'], 'readwrite');
  tx.objectStore('kv').clear();
  tx.objectStore('files').clear();
  await done(tx);
}

let blobsOk = true;
export async function putFile(name, { blob, thumb }) {
  const put = async value => {
    const tx = (await db()).transaction('files', 'readwrite');
    tx.objectStore('files').put(value, name);
    await done(tx);
  };
  if (blobsOk) {
    try { return await put({ blob, thumb }); } catch { blobsOk = false; }
  }
  await put({ blob: await toBuf(blob), thumb: await toBuf(thumb) });
}

export async function saveMeta(meta) {
  const tx = (await db()).transaction('kv', 'readwrite');
  tx.objectStore('kv').put(meta, 'journal');
  await done(tx);
}

/** The loaded journal, shared with viewer.js: { meta, files }. */
export const current = {};
