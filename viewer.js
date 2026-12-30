// The viewer UI. Loaded by app.js once the journal has been read from IndexedDB (store.current).
import { current } from './store.js';

const ENTRIES = current.meta.entries;
const SUMMARIES = current.meta.summaries;
const urlOf = new Map(), thumbOf = new Map();  // Resources name -> blob: URL, full blob: URL -> thumbnail blob: URL
for (const [name, { blob, thumb }] of current.files) {
  const url = URL.createObjectURL(blob);
  urlOf.set(name, url);
  if (thumb) thumbOf.set(url, URL.createObjectURL(thumb));
}

const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
const WD = '日月火水木金土';
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const smooth = () => reduceMotion.matches ? 'instant' : 'smooth';
const transition = fn => document.startViewTransition && !reduceMotion.matches && !document.hidden ? document.startViewTransition(fn) : fn();
$('journalCss').textContent = current.meta.css;
const list = $('list'), hdr = $('top'), side = $('side');
new ResizeObserver(() => document.documentElement.style.setProperty('--hdr', hdr.offsetHeight + 'px')).observe(hdr);
const closeSide = () => side.matches(':popover-open') && side.hidePopover();

function tagChip(t) {
  const b = h('button', { className: 'chip', type: 'button', textContent: '#' + t });
  b.dataset.tag = t;
  return b;
}

// ---------- entries ----------
const months = new Map();  // 'YYYY-MM' -> { sec, count, link, total, n }
const items = ENTRIES.map((e, i) => {
  const el = h('article', { className: 'entry', tabIndex: 0 });
  el.dataset.i = i;
  el.innerHTML = e.html;
  el.querySelector('.pageHeader')?.remove();

  const grid = el.querySelector('.assetGrid');
  const cells = grid ? [...grid.querySelectorAll('.gridItem')] : [];
  if (grid && !cells.length) grid.remove();
  if (cells.length > 1) cells[0].dataset.more = cells.length - 1;
  const imgs = [...el.querySelectorAll('.gridItem img')];
  for (const node of el.querySelectorAll('[data-res-src], [data-res-href], [data-res-poster]')) {
    for (const attr of ['src', 'href', 'poster']) {
      const url = urlOf.get(node.getAttribute('data-res-' + attr));
      if (url) node.setAttribute(attr, url);
    }
  }
  for (const img of el.querySelectorAll('img')) {
    img.decoding = 'async';
    img.alt = '';
    const src = img.getAttribute('src'), thumb = thumbOf.get(src);
    if (thumb) img.srcset = `${thumb} 640w, ${src} 1600w`;
  }
  for (const a of el.querySelectorAll('a[href^="http"]')) Object.assign(a, { target: '_blank', rel: 'noopener noreferrer' });

  const m = e.title.match(/^Day\s*(\d+)\s*[:：]?\s*/i);
  const title = el.querySelector('.title');
  if (title && m) title.textContent = e.title.slice(m[0].length);
  if (title && !title.textContent.trim()) title.remove();
  // tags are shown as chips, so drop tag-only (and stray empty) paragraphs
  for (const p of el.querySelectorAll('p')) if (!p.textContent.replace(/(^|\s)#[^\s#]+/g, '').trim()) p.remove();
  const body = el.querySelector('.bodyText');
  if (body && !body.textContent.trim()) body.remove();

  const dt = parseDate(e.date);
  const time = h('time', { dateTime: e.date }, h('b', { textContent: dt.getDate() }), h('span', { textContent: `${dt.getMonth() + 1}月 ${WD[dt.getDay()]}曜` }));
  time.dataset.wd = dt.getDay();
  const head = h('header', { className: 'entry-head' }, time);
  if (m) head.append(h('span', { className: 'day', textContent: `Day ${m[1]}` }));
  el.prepend(head);
  if (e.tags.length) el.append(h('footer', { className: 'entry-tags' }, ...e.tags.map(tagChip)));

  const key = e.date.slice(0, 7);
  let mo = months.get(key);
  if (!mo) {
    const [y, mm] = key.split('-');
    const count = h('small');
    const box = h('div', { className: 'entries' });
    const sec = h('section', { className: 'month' }, h('h2', { className: 'month-head' }, h('span', { textContent: `${y}年${+mm}月` }), count), box);
    list.append(sec);
    mo = { key, label: `${y}年${+mm}月`, sec, box, count, total: 0, n: 0 };
    months.set(key, mo);
  }
  mo.box.append(el);
  mo.total++;
  const len = (title?.textContent.length || 0) + (body?.textContent.length || 0);
  return { e, el, mo, imgs, len, text: `${e.title}\n${el.textContent}`.toLowerCase() };
});

// ---------- sidebar: stats, heatmap, months ----------
const dates = ENTRIES.map(e => e.date);
const first = dates.length ? parseDate(dates.at(-1)) : new Date(), last = dates.length ? parseDate(dates[0]) : new Date();
const stat = (n, label) => h('div', {}, h('b', { textContent: n }), h('span', { textContent: label }));
$('stats').append(
  stat(items.length, '記事'),
  stat(items.reduce((s, it) => s + it.imgs.length, 0), '写真'),
  stat(Math.round((last - first) / 864e5) + 1, '日間'),
);

const byDate = new Map();
items.forEach((it, i) => byDate.set(it.e.date, [...(byDate.get(it.e.date) || []), i]));
const lens = items.map(it => it.len).sort((a, b) => a - b);
const q = p => lens[Math.floor((lens.length - 1) * p)] ?? 0;
const level = n => n <= q(.25) ? 1 : n <= q(.5) ? 2 : n <= q(.75) ? 3 : 4;
const heat = $('heat'), heatCells = [];
{
  const start = new Date(first);
  start.setDate(start.getDate() - start.getDay());
  let col = 0;
  for (const d = new Date(start); d <= last; d.setDate(d.getDate() + 1)) {
    const row = d.getDay();
    if (row === 0 && d > start) col++;
    if (d.getDate() === 1 || (+d === +start && first.getDate() <= 18)) {
      const label = h('span', { textContent: `${(d.getDate() === 1 ? d : first).getMonth() + 1}月` });
      label.style.gridArea = `1 / ${col + 1} / 2 / span 4`;
      heat.append(label);
    }
    const key = ymd(d), idx = byDate.get(key);
    const c = h('i');
    c.style.gridArea = `${row + 2} / ${col + 1}`;
    if (idx) {
      c.dataset.i = idx[0];
      c.className = 'lv' + level(Math.max(...idx.map(i => items[i].len)));
      c.title = `${key}  ${items[idx[0]].e.title}`;
      heatCells.push([c, idx]);
    } else if (d < first) c.className = 'out';
    else c.title = key;
    heat.append(c);
  }
  heat.style.setProperty('--cols', col + 1);
  heat.parentElement.scrollLeft = 1e6;
}
heat.onclick = ev => { const c = ev.target.closest('[data-i]'); c && jumpTo(+c.dataset.i); };

for (const mo of months.values()) {
  mo.link = h('a', { href: '#' }, h('span', { textContent: mo.label }), h('small'));
  mo.link.onclick = ev => { ev.preventDefault(); closeSide(); mo.sec.scrollIntoView({ behavior: smooth() }); };
  $('months').append(mo.link);
}

// ---------- tags ----------
const counts = {};
ENTRIES.forEach(e => e.tags.forEach(t => counts[t] = (counts[t] || 0) + 1));
const tagBtns = new Map();
for (const t of Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b))) {
  const b = tagChip(t);
  b.append(h('small'));
  tagBtns.set(t, b);
  $('tags').append(b);
}
$('tags').onclick = ev => { const c = ev.target.closest('[data-tag]'); c && toggleTag(c.dataset.tag); };

// ---------- filtering ----------
const state = { q: [], from: '', to: '', mode: 'or', tags: new Set() };
let vis = items.map(() => true);

function toggleTag(t) {
  state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t);
  if ($('reader').open) $('reader').close();
  apply();
  tagBtns.get(t)?.scrollIntoView({ behavior: smooth(), block: 'nearest', inline: 'nearest' });
}

function apply(animate = true) {
  const sel = [...state.tags], facet = {};
  let n = 0;
  for (const mo of months.values()) mo.n = 0;
  vis = items.map(({ e, text, mo }) => {
    const base = state.q.every(w => text.includes(w)) && (!state.from || e.date >= state.from) && (!state.to || e.date <= state.to);
    if (base) e.tags.forEach(t => facet[t] = (facet[t] || 0) + 1);
    const ok = base && (!sel.length || (state.mode === 'and' ? sel.every(t => e.tags.includes(t)) : sel.some(t => e.tags.includes(t))));
    if (ok) { n++; mo.n++; }
    return ok;
  });
  const update = () => {
    items.forEach((it, i) => it.el.hidden = !vis[i]);
    for (const mo of months.values()) {
      mo.sec.hidden = !mo.n;
      mo.count.textContent = mo.n === mo.total ? `${mo.total}件` : `${mo.n} / ${mo.total}件`;
      mo.link.lastChild.textContent = mo.n;
      mo.link.classList.toggle('off', !mo.n);
    }
    tagBtns.forEach((b, t) => {
      b.lastChild.textContent = facet[t] || 0;
      b.classList.toggle('zero', !facet[t]);
      b.setAttribute('aria-pressed', state.tags.has(t));
    });
    for (const c of list.querySelectorAll('.entry-tags .chip')) c.setAttribute('aria-pressed', state.tags.has(c.dataset.tag));
    heatCells.forEach(([c, idx]) => c.classList.toggle('off', !idx.some(i => vis[i])));
    $('mode').textContent = state.mode.toUpperCase();
    const parts = [];
    if (sel.length) parts.push(sel.map(t => '#' + t).join(state.mode === 'and' ? ' AND ' : ' OR '));
    if (state.from || state.to) parts.push(`${state.from || '…'} 〜 ${state.to || '…'}`);
    if (state.q.length) parts.push(`「${state.q.join(' ')}」`);
    $('count').textContent = `${n} / ${items.length} 件`;
    $('active').textContent = parts.join(' · ');
    $('clear').hidden = !parts.length;
    $('memory').hidden = !memories.length || parts.length > 0;
    $('empty').hidden = n > 0;
    $('randomBtn').disabled = n === 0;
    spy();
  };
  animate ? transition(update) : update();
  highlight();
}

function clearFilters(animate = true) {
  Object.assign(state, { q: [], from: '', to: '', mode: 'or' });
  state.tags.clear();
  $('q').value = $('from').value = $('to').value = '';
  apply(animate);
}

let qTimer;
$('q').addEventListener('input', () => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => {
    state.q = $('q').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    apply(false);
  }, 120);
});
for (const id of ['from', 'to']) $(id).addEventListener('change', () => { state[id] = $(id).value; apply(); });
$('mode').onclick = () => { state.mode = state.mode === 'or' ? 'and' : 'or'; apply(); };
$('clear').onclick = () => clearFilters();

// search hits: CSS Custom Highlight API (no DOM mutation)
function highlight() {
  if (!window.Highlight || !CSS.highlights) return;
  if (!state.q.length) return CSS.highlights.delete('q');
  const ranges = [];
  const roots = items.filter((_, i) => vis[i]).map(it => it.el);
  if ($('reader').open) roots.push($('readerBody'));
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const s = node.data.toLowerCase();
      for (const w of state.q) {
        for (let i = s.indexOf(w); i >= 0; i = s.indexOf(w, i + w.length)) {
          ranges.push(new StaticRange({ startContainer: node, startOffset: i, endContainer: node, endOffset: i + w.length }));
        }
      }
    }
  }
  CSS.highlights.set('q', new Highlight(...ranges));
}

function jumpTo(i) {
  const el = items[i].el;
  if (!vis[i]) clearFilters(false);
  closeSide();
  el.scrollIntoView({ behavior: smooth(), block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

// ---------- view mode ----------
let view = localStorage.getItem('view') === 'timeline' ? 'timeline' : 'grid';
function setSizes(it, imgs, timeline) {
  const sizes = !timeline ? '(max-width: 600px) 50vw, 300px'
    : it.imgs.length === 1 ? '(max-width: 720px) 100vw, 680px' : '(max-width: 720px) 50vw, 340px';
  for (const img of imgs) img.sizes = sizes;
}
function setView(v, animate = true) {
  const anchor = document.body.dataset.tab === 'entries' && scrollY > 0
    ? items.find((it, i) => vis[i] && it.el.getBoundingClientRect().bottom > hdr.offsetHeight + 60)?.el : null;
  const run = () => {
    view = v;
    localStorage.setItem('view', v);
    list.classList.toggle('gr', v === 'grid');
    list.classList.toggle('tl', v === 'timeline');
    $('memory').classList.toggle('tl', v === 'timeline');
    for (const b of $('view').children) b.setAttribute('aria-pressed', b.dataset.view === v);
    for (const it of items) setSizes(it, it.imgs, v === 'timeline');
    anchor?.scrollIntoView({ behavior: 'instant', block: 'start' });
  };
  animate ? transition(run) : run();
}
$('view').onclick = ev => { const b = ev.target.closest('[data-view]'); b && b.dataset.view !== view && setView(b.dataset.view); };

// ---------- entry interactions ----------
list.addEventListener('click', ev => {
  const chip = ev.target.closest('[data-tag]');
  if (chip) return toggleTag(chip.dataset.tag);
  const art = ev.target.closest('.entry');
  if (!art) return;
  if (view === 'grid') { readerFromList = true; return openReader(+art.dataset.i); }
  const img = ev.target.closest('.gridItem img');
  if (img) openZoom(art, img);
});

// reader (grid view -> full entry, ←/→ to move)
const reader = $('reader');
let readerIdx = -1, readerFromList = false;  // only scroll back to the card if opened from the list
let readerRandom = false;  // opened via "ランダム": show the shuffle button until the reader is closed
const visibleIdx = () => items.flatMap((_, i) => vis[i] ? [i] : []);
function openReader(i, dir = 0, random = false) {
  readerIdx = i;
  readerRandom = random || (reader.open && readerRandom);
  $('shuffleReader').hidden = !readerRandom;
  const it = items[i];
  const clone = it.el.cloneNode(true);
  clone.classList.remove('flash');
  clone.removeAttribute('tabindex');
  clone.style.setProperty('--dx', `${dir * 40}px`);
  setSizes(it, clone.querySelectorAll('.gridItem img'), true);
  $('readerBody').replaceChildren(clone);
  $('readerBody').scrollTop = 0;
  const v = visibleIdx(), p = v.indexOf(i);
  $('prev').disabled = p <= 0;
  $('next').disabled = p < 0 || p >= v.length - 1;
  $('readerPos').textContent = p >= 0 ? `${p + 1} / ${v.length}` : '';
  if (!reader.open) reader.showModal();
  highlight();
}
// Random entry among the visible ones; every pick is independent and uniform (the same entry may come up again).
function openRandom() {
  const v = visibleIdx();
  if (v.length) openReader(v[Math.floor(Math.random() * v.length)], reader.open ? 1 : 0, true);
}
$('randomBtn').onclick = openRandom;
$('shuffleReader').onclick = openRandom;
function stepReader(d) {
  const v = visibleIdx(), j = v[v.indexOf(readerIdx) + d];
  if (j != null) openReader(j, d);
}
$('prev').onclick = () => stepReader(-1);
$('next').onclick = () => stepReader(1);
$('closeReader').onclick = () => reader.close();
reader.addEventListener('click', ev => {
  if (ev.target === reader) return reader.close();
  const chip = ev.target.closest('#readerBody [data-tag]');
  if (chip) return toggleTag(chip.dataset.tag);
  const img = ev.target.closest('#readerBody .gridItem img');
  if (img) openZoom($('readerBody'), img);
});
reader.addEventListener('close', () => {
  if (readerFromList) items[readerIdx]?.el.scrollIntoView({ behavior: smooth(), block: 'nearest' });
  readerFromList = false;
  highlight();
});

// lightbox
const zoom = $('zoom'), zoomImg = $('zoomImg');
let zoomSrcs = [], zoomPos = 0, swiped = false, sx = null;
function openZoom(root, img) {
  zoomSrcs = [...root.querySelectorAll('.gridItem img')].map(i => i.getAttribute('src'));
  zoomPos = Math.max(0, zoomSrcs.indexOf(img.getAttribute('src')));
  showZoom();
  zoom.showModal();
}
function showZoom() {
  const full = zoomSrcs[zoomPos];
  const pre = new Image();
  pre.src = full;
  if (pre.complete || !thumbOf.has(full)) zoomImg.src = full;
  else {  // show the thumbnail until the full image is decoded
    zoomImg.src = thumbOf.get(full);
    pre.onload = () => { if (zoomSrcs[zoomPos] === full) zoomImg.src = full; };
  }
  const many = zoomSrcs.length > 1;
  $('zprev').hidden = $('znext').hidden = !many;
  $('zoomCount').textContent = many ? `${zoomPos + 1} / ${zoomSrcs.length}` : '';
}
function stepZoom(d) {
  if (zoomSrcs.length < 2) return;
  zoomPos = (zoomPos + d + zoomSrcs.length) % zoomSrcs.length;
  showZoom();
}
$('zprev').onclick = ev => { ev.stopPropagation(); stepZoom(-1); };
$('znext').onclick = ev => { ev.stopPropagation(); stepZoom(1); };
zoom.addEventListener('pointerdown', ev => sx = ev.clientX);
zoom.addEventListener('pointerup', ev => {
  if (sx != null && Math.abs(ev.clientX - sx) > 50) { stepZoom(ev.clientX < sx ? 1 : -1); swiped = true; }
  sx = null;
});
zoom.addEventListener('click', () => { swiped ? (swiped = false) : zoom.close(); });

// keyboard
document.addEventListener('keydown', ev => {
  const k = ev.key;
  if (zoom.open) { if (k === 'ArrowLeft') stepZoom(-1); else if (k === 'ArrowRight') stepZoom(1); return; }
  const plainR = (k === 'r' || k === 'R') && !ev.metaKey && !ev.ctrlKey && !ev.altKey;
  if (reader.open) {
    if (k === 'ArrowLeft') stepReader(-1);
    else if (k === 'ArrowRight') stepReader(1);
    else if (plainR && readerRandom) openRandom();
    return;
  }
  const active = document.activeElement;
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(active?.tagName);
  if (plainR && !typing && document.body.dataset.tab === 'entries') return openRandom();
  if ((k === '/' && !typing) || (k === 'k' && (ev.metaKey || ev.ctrlKey))) {
    ev.preventDefault();
    if (document.body.dataset.tab !== 'entries') location.hash = '';
    $('q').focus();
    $('q').select();
  } else if (k === 'Escape' && active === $('q') && !$('q').value) {
    $('q').blur();
  } else if (k === 'Enter' && !typing && view === 'grid' && active?.matches('.entry')) {
    readerFromList = true;
    openReader(+active.dataset.i);
  }
});

// ---------- summaries ----------
const sumTargets = [];
for (const s of [...SUMMARIES].reverse()) {  // newest first
  const a = h('article', { className: 'summary', id: s.key });
  a.innerHTML = s.html;
  $('summaries').append(a);
  const head = a.querySelector('h2')?.textContent || '';
  const [y, m] = s.key.split('-');
  const label = /^\d{4}-\d{2}$/.test(s.key) ? `${y}年${+m}月` : s.key;
  const sub = head.split('—')[1]?.trim();
  const n = head.match(/（(\d+)件）/)?.[1];
  const link = h('a', { href: '#' + s.key }, h('span', { textContent: label }, ...(sub ? [h('em', { textContent: sub })] : [])), h('small', { textContent: n || '' }));
  link.onclick = ev => {
    ev.preventDefault();
    closeSide();
    history.replaceState(null, '', '#' + s.key);
    a.scrollIntoView({ behavior: smooth() });
  };
  $('sumNav').append(link);
  sumTargets.push([a, link]);
}

// ---------- tabs ----------
const scrollMem = { entries: 0, summary: 0 };
function showTab() {
  const month = SUMMARIES.find(s => '#' + s.key === location.hash);
  const tab = SUMMARIES.length && (location.hash === '#summary' || month) ? 'summary' : 'entries';
  const prev = document.body.dataset.tab;
  const target = () => month ? $(month.key).scrollIntoView({ behavior: 'instant' }) : scrollTo({ top: scrollMem[tab], behavior: 'instant' });
  if (prev === tab && document.body.dataset.ready) {
    month ? $(month.key).scrollIntoView({ behavior: smooth() }) : scrollTo({ top: 0, behavior: smooth() });
    return;
  }
  const run = () => {
    if (document.body.dataset.ready) scrollMem[prev] = scrollY;
    document.body.dataset.tab = tab;
    for (const a of $('tabs').children) {
      const on = a.getAttribute('href') === (tab === 'summary' ? '#summary' : '#');
      on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    }
    target();
    spy();
  };
  document.body.dataset.ready ? transition(run) : run();
  document.body.dataset.ready = 1;
}
addEventListener('hashchange', showTab);

// ---------- scroll: scrollspy + back to top ----------
function spy() {
  const pairs = document.body.dataset.tab === 'summary' ? sumTargets : [...months.values()].filter(mo => mo.n).map(mo => [mo.sec, mo.link]);
  const y = hdr.offsetHeight + 80;
  let cur = pairs[0]?.[1];
  for (const [el, link] of pairs) if (el.getBoundingClientRect().top <= y) cur = link;
  for (const [, link] of [...sumTargets, ...[...months.values()].map(mo => [mo.sec, mo.link])]) {
    link.setAttribute('aria-current', link === cur);
  }
}
let raf = 0;
addEventListener('scroll', () => {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    spy();
    $('toTop').classList.toggle('show', scrollY > 800);
  });
}, { passive: true });
$('toTop').onclick = () => scrollTo({ top: 0, behavior: smooth() });

// ---------- memories: "N か月前 / N 年前の今日" ----------
// For each N, the entry on exactly that day, or else the nearest one within ±3 days ("のこの頃").
const memories = [];
{
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let k = 1; ; k++) {
    const y = today.getFullYear(), m = today.getMonth() - k;
    const day = Math.min(today.getDate(), new Date(y, m + 1, 0).getDate());  // clamp to month end
    const target = new Date(y, m, day);
    if (target - first < -3 * 864e5) break;
    const ago = k % 12 === 0 ? `${k / 12}年前` : `${k}か月前`;
    for (const off of [0, 1, -1, 2, -2, 3, -3]) {
      const d = new Date(y, m, day + off);
      const idx = byDate.get(ymd(d));
      if (!idx || d >= today) continue;
      const exact = off === 0 && day === today.getDate();
      memories.push({ i: idx[0], ago, label: ago + (exact ? 'の今日' : 'のこの頃') });
      break;
    }
  }
}
let memPos = -1;
function showMemory(pos) {
  memPos = pos;
  const { i, label } = memories[pos];
  const { e, imgs, el } = items[i];
  const dt = parseDate(e.date);
  const src = imgs[0]?.getAttribute('src');
  const thumb = h('div', { className: 'mem-thumb' });
  if (src) thumb.append(h('img', { src: thumbOf.get(src) ?? src, alt: '', decoding: 'async' }));
  else thumb.textContent = dt.getDate();
  const day = el.querySelector('.day')?.textContent;
  $('memCard').replaceChildren(thumb, h('div', { className: 'mem-body' },
    h('div', { className: 'mem-label', textContent: label }),
    h('div', { className: 'mem-date', textContent: `${dt.getFullYear()}年${dt.getMonth() + 1}月${dt.getDate()}日（${WD[dt.getDay()]}）${day ? ' · ' + day : ''}` }),
    h('div', { className: 'mem-title', textContent: el.querySelector('.title')?.textContent || '' }),
  ));
  for (const [j, c] of [...$('memChips').children].entries()) c.setAttribute('aria-pressed', j === pos);
}
if (memories.length) {
  if (memories.length > 1) {
    for (const [j, mem] of memories.entries()) {
      const c = h('button', { className: 'chip', type: 'button', textContent: mem.ago });
      c.onclick = () => showMemory(j);
      $('memChips').append(c);
    }
  }
  $('memShuffle').hidden = memories.length < 2;
  $('memShuffle').onclick = () => showMemory((memPos + 1 + Math.floor(Math.random() * (memories.length - 1))) % memories.length);
  $('memCard').onclick = () => openReader(memories[memPos].i);
  showMemory(Math.floor(Math.random() * memories.length));
}

$('tabs').hidden = !SUMMARIES.length;
setView(view, false);
apply(false);
showTab();
