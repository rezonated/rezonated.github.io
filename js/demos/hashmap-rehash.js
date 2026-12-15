import { h, row, button, choice, readout } from './ui.js';

const N = 'figure.demo[data-demo="hashmap-rehash"]';
const CSS = `
@@ .hr-grid { display: flex; flex-direction: column; gap: 2px; margin: .4rem 0; min-height: 350px; }
@@ .hr-row { display: flex; align-items: center; height: 20px; font-family: var(--font-mono); font-size: .78em; }
@@ .hr-idx { width: 1.8em; text-align: right; color: var(--demo-text-2); margin-right: .4rem; flex: none; }
@@ .hr-head { width: 22px; height: 18px; flex: none; border: 1px solid var(--demo-border); border-radius: 3px; box-sizing: border-box; }
@@ .hr-head.on { background: var(--demo-text-2); border-color: var(--demo-text-2); }
@@ .hr-link { width: 10px; height: 0; border-top: 1px solid var(--demo-text-2); flex: none; }
@@ .hr-node { height: 18px; min-width: 34px; padding: 0 .3rem; box-sizing: border-box; border: 1px solid var(--demo-text-2); border-radius: 3px; display: inline-flex; align-items: center; justify-content: center; flex: none; background: var(--demo-surface); color: var(--demo-text); }
@@ .hr-node.new { border-color: var(--demo-1); background: color-mix(in srgb, var(--demo-1) 30%, var(--demo-surface)); }
@@ .hr-node.moved { border-color: var(--demo-2); background: color-mix(in srgb, var(--demo-2) 30%, var(--demo-surface)); }
@@ .hr-off { margin-left: .4rem; color: var(--demo-text-2); font-size: .9em; }
@@ .hr-status { min-height: 4.2em; margin: .2rem 0 .4rem; }
@@ .hr-status code { font-size: .95em; }
@@ .hr-key { display: flex; gap: 1rem; flex-wrap: wrap; color: var(--demo-text-2); font-size: .8em; margin-top: .3rem; }
@@ .hr-key i { display: inline-block; width: 12px; height: 12px; border: 1px solid; border-radius: 3px; vertical-align: -2px; margin-right: .3rem; }
@@ .hr-stats { display: flex; flex-wrap: wrap; gap: .2rem 1.2rem; margin-bottom: .3rem; }
`.replaceAll('@@', N);

function hash(k) {
  let x = k >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) >>> 0;
}
const hex = (v) => '0x' + v.toString(16).toUpperCase().padStart(8, '0');

const MODES = {
  chain: { start: 4, preload: 4, maxLoad: 1, label: 'longest chain', limit: 16 },
  open: { start: 8, preload: 6, maxLoad: 0.875, label: 'longest probe', limit: 14 },
};

export function mount(stage) {
  const style = h('style', { text: CSS });
  stage.append(style);
  let mode = 'chain';
  let seed = 7;
  const nextKey = (used) => {
    for (;;) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; const k = 100 + ((seed >>> 8) % 900); if (!used.has(k)) return k; }
  };

  // chain: b = array of key arrays. open: b = array of key or 0.
  let st, status, tags;
  const keysOf = () => (mode === 'chain' ? st.b.flat() : st.b.filter(Boolean));
  const bucketOf = (k, n) => hash(k) % n;

  function place(b, n, k) {
    if (mode === 'chain') { b[bucketOf(k, n)].push(k); return; }
    let i = bucketOf(k, n);
    while (b[i]) i = (i + 1) % n;
    b[i] = k;
  }
  function empty(n) { return mode === 'chain' ? Array.from({ length: n }, () => []) : new Array(n).fill(0); }
  function rebuild(keys, n) { const b = empty(n); for (const k of keys) place(b, n, k); return b; }
  function posOfKey(k) {
    if (mode === 'chain') { for (let i = 0; i < st.n; i++) if (st.b[i].includes(k)) return i; return -1; }
    return st.b.indexOf(k);
  }

  function reset() {
    const m = MODES[mode];
    seed = 7;
    st = { n: m.start, b: empty(m.start), size: 0 };
    const used = new Set();
    for (let i = 0; i < m.preload; i++) { const k = nextKey(used); used.add(k); place(st.b, st.n, k); st.size++; }
    tags = new Map();
    status = { html: null };
    render();
  }

  function insert(count) {
    const m = MODES[mode];
    const used = new Set(keysOf());
    const before = new Map();
    for (const k of keysOf()) before.set(k, posOfKey(k));
    const startN = st.n;
    let last = null, rehashes = 0;
    tags = new Map();
    for (let i = 0; i < count && st.size < m.limit; i++) {
      const k = nextKey(used); used.add(k);
      if (st.size + 1 > st.n * m.maxLoad) {
        st.n *= 2; st.b = rebuild(keysOf(), st.n); rehashes++;
      }
      place(st.b, st.n, k); st.size++;
      last = { k, h: hash(k), n: st.n };
      tags.set(k, 'new');
    }
    if (!last) return;
    if (rehashes) for (const [k, p0] of before) if (posOfKey(k) !== p0) tags.set(k, 'moved');
    const moved = [...tags.values()].filter((t) => t === 'moved').length;
    const what = mode === 'chain' ? 'bucket' : 'slot';
    let msg = 'Inserted <code>' + last.k + '</code>. hash = <code>' + hex(last.h) + '</code>, hash % ' + last.n + ' = ' + what + ' <code>' + (last.h % last.n) + '</code>.';
    if (rehashes) {
      msg += ' Rehash ' + startN + ' to ' + st.n + ' ' + what + 's: ' + moved + ' of ' + before.size + ' old keys now sit in a different ' + what + '. ' +
        (mode === 'chain' ? 'The nodes stay where they are in memory. Only the links change.' : 'Every element is moved into the new array.');
    }
    status.html = msg;
    render();
  }

  const r = row(stage);
  const bIns = button(r, 'Insert', () => insert(1));
  const bIns10 = button(r, 'Insert 10', () => insert(10));
  button(r, 'Reset', reset);
  choice(r, 'Table', [
    { value: 'chain', label: 'unordered_map (chaining)' },
    { value: 'open', label: 'open addressing' },
  ], mode, (v) => { mode = v; reset(); });

  const stats = h('div', { class: 'hr-stats' });
  stage.append(stats);
  const rSize = readout(stats, 'size');
  const rBuckets = readout(stats, 'bucket_count');
  const rLoad = readout(stats, 'load factor');
  const rLong = readout(stats, 'longest chain');
  const rLongLabel = stats.lastChild.firstChild;
  const rBucketLabel = stats.children[1].firstChild;
  const statusEl = h('div', { class: 'hr-status' });
  stage.append(statusEl);
  const grid = h('div', { class: 'hr-grid' });
  stage.append(grid);
  stage.append(h('div', { class: 'hr-key' },
    h('span', {}, h('i', { style: 'border-color: var(--demo-1)' }), 'new key'),
    h('span', {}, h('i', { style: 'border-color: var(--demo-2)' }), 'moved by the rehash')));

  function render() {
    const m = MODES[mode];
    let longest = 0;
    grid.textContent = '';
    for (let i = 0; i < st.n; i++) {
      const rowEl = h('div', { class: 'hr-row' }, h('span', { class: 'hr-idx', text: String(i) }));
      if (mode === 'chain') {
        const chain = st.b[i];
        longest = Math.max(longest, chain.length);
        rowEl.append(h('span', { class: 'hr-head' + (chain.length ? ' on' : '') }));
        for (const k of chain) rowEl.append(h('span', { class: 'hr-link' }), h('span', { class: 'hr-node ' + (tags.get(k) || ''), text: String(k) }));
      } else {
        const k = st.b[i];
        if (k) {
          const d = (i - bucketOf(k, st.n) + st.n) % st.n;
          longest = Math.max(longest, d + 1);
          rowEl.append(h('span', { class: 'hr-node ' + (tags.get(k) || ''), text: String(k) }));
          if (d) rowEl.append(h('span', { class: 'hr-off', text: 'home ' + bucketOf(k, st.n) + ', +' + d }));
        } else rowEl.append(h('span', { class: 'hr-head' }));
      }
      grid.append(rowEl);
    }
    rSize.set(String(st.size));
    rBuckets.set(String(st.n));
    rLoad.set(+(st.size / st.n).toFixed(3) + ' (max ' + m.maxLoad + ')');
    rLong.set(String(longest));
    rLongLabel.textContent = m.label + ' ';
    rBucketLabel.textContent = (mode === 'chain' ? 'bucket_count' : 'slots') + ' ';
    const full = st.size >= m.limit;
    bIns.disabled = full; bIns10.disabled = full;
    statusEl.innerHTML = status.html || (mode === 'chain'
      ? 'Load factor is at the limit. The next <code>Insert</code> pushes it past <code>max_load_factor()</code> and rehashes. A filled box is a bucket pointing at a chain of heap nodes.'
      : 'Elements live in one flat array. A collision moves to the next slot (linear probing). Rehash when the load would pass ' + m.maxLoad + '.');
    if (full) statusEl.innerHTML += ' The demo stops at ' + m.limit + ' keys. Press Reset.';
  }

  reset();
  return { destroy() { style.remove(); } };
}
