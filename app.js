// Entry point: register the service worker, load the journal from IndexedDB, and handle import / deletion.
import { fromDataTransfer, fromFileList, importFiles } from './import.js';
import * as store from './store.js';

// Stamped by build.py: JST time of the last commit touching the app (e.g. 2026.12.31-0912).
const APP_VERSION = '2026.12.31-0050';
const $ = id => document.getElementById(id);

// Refuse to run inside a frame (clickjacking). GitHub Pages cannot send frame-ancestors / X-Frame-Options headers,
// and frame-ancestors is ignored in a <meta> CSP.
if (window.top !== window.self) {
  document.body.dataset.state = 'framed';
  const link = Object.assign(document.createElement('a'), { href: location.href, target: '_blank', rel: 'noopener', textContent: '新しいタブで開く' });
  const msg = Object.assign(document.createElement('p'), { className: 'framed', textContent: 'このアプリはほかのページに埋め込んだ状態では使えません。' });
  msg.append(document.createElement('br'), link);
  document.body.append(msg);
  throw new Error('Journal: refusing to run inside a frame');
}
const dlg = $('importer'), box = $('drop');
$('appVersion').textContent = `バージョン ${APP_VERSION}`;

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('service worker:', err));
}

const fmtBytes = n => n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : `${Math.round(n / 2 ** 20)} MB`;

async function showInfo() {
  const meta = store.current.meta;
  $('impManage').hidden = !meta;
  if (!meta) return;
  const rows = [
    ['記事', `${meta.entries.length} 件`],
    ['写真など', `${store.current.files.size} 件`],
    ['まとめ', `${meta.summaries.length} 件`],
    ['読み込み日時', new Date(meta.importedAt).toLocaleString('ja-JP')],
  ];
  const est = await navigator.storage?.estimate?.().catch(() => null);
  if (est?.usage) rows.push(['使用量', fmtBytes(est.usage)]);
  const persisted = await navigator.storage?.persisted?.().catch(() => null);
  if (persisted != null) rows.push(['保存', persisted ? '永続化済み（自動では消えません）' : 'ブラウザが容量不足時に削除する場合があります']);
  $('impInfo').replaceChildren(...rows.flatMap(([k, v]) => [Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v })]));
}

function openImporter() {
  $('impStatus').hidden = true;
  showInfo();
  if (!dlg.open) dlg.showModal();
}

const busy = () => box.classList.contains('busy');
dlg.addEventListener('cancel', ev => { if (busy() || !store.current.meta) ev.preventDefault(); });
$('impClose').onclick = () => dlg.close();
$('menuBtn').onclick = openImporter;
if (!('webkitdirectory' in HTMLInputElement.prototype)) $('pickDirBtn').hidden = true;

async function run(getFiles) {
  if (busy()) return;
  box.classList.add('busy');
  $('impStatus').hidden = false;
  $('impMsg').className = '';
  const prog = $('impProg');
  const report = (msg, done, total) => {
    $('impMsg').textContent = total ? `${msg}… ${done} / ${total}` : `${msg}…`;
    total ? Object.assign(prog, { max: total, value: done }) : prog.removeAttribute('value');
  };
  try {
    report('ファイルを確認中');
    const r = await importFiles(await getFiles(), report);
    report(r.entries ? `${r.entries} 件の記事を読み込みました` : `まとめを ${r.summaries} 件読み込みました`, 1, 1);
    setTimeout(() => location.reload(), 400);
  } catch (err) {
    console.error(err);
    $('impMsg').textContent = err?.message || String(err ?? '読み込みに失敗しました');
    $('impMsg').className = 'error';
    prog.value = 0;
    box.classList.remove('busy');
    if (!(await store.loadMeta())) { store.current.meta = null; document.body.dataset.state = 'empty'; showInfo(); }
  }
}

for (const id of ['pickFiles', 'pickDir']) {
  $(id).addEventListener('change', ev => {
    const files = [...ev.target.files];
    ev.target.value = '';
    if (files.length) run(() => fromFileList(files));
  });
}
box.addEventListener('dragover', ev => { ev.preventDefault(); box.classList.add('over'); });
box.addEventListener('dragleave', ev => { if (!box.contains(ev.relatedTarget)) box.classList.remove('over'); });
box.addEventListener('drop', ev => {
  ev.preventDefault();
  box.classList.remove('over');
  run(() => fromDataTransfer(ev.dataTransfer));
});

$('impDelete').onclick = async () => {
  if (!confirm('この端末に保存したジャーナルのデータをすべて削除します。よろしいですか？')) return;
  await store.clearAll();
  location.reload();
};

// ---------- boot ----------
try {
  store.current.meta = await store.loadMeta();
  if (store.current.meta) store.current.files = await store.loadFiles();
} catch (err) {
  console.error(err);
  store.current.meta = null;
}
if (store.current.meta) {
  document.body.dataset.state = 'ready';
  await import('./viewer.js');
} else {
  document.body.dataset.state = 'empty';
  openImporter();
}
