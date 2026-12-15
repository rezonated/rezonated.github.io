import { h, s, row, button, choice, readout } from './ui.js';

const NAME = 'gc-reachability';
const CSS = `
figure.demo[data-demo="${NAME}"] .gcr-svg text { font-family: var(--font-mono); }
figure.demo[data-demo="${NAME}"] .gcr-svg .gcr-tag, figure.demo[data-demo="${NAME}"] .gcr-svg .gcr-badge { font-family: system-ui, "Segoe UI", sans-serif; }
figure.demo[data-demo="${NAME}"] .demo-choice { max-width: 100%; }
figure.demo[data-demo="${NAME}"] .demo-choice span { white-space: nowrap; }
figure.demo[data-demo="${NAME}"] select { min-width: 0; max-width: 100%; text-overflow: ellipsis; }
figure.demo[data-demo="${NAME}"] .gcr-hit { cursor: pointer; }
figure.demo[data-demo="${NAME}"] .gcr-legend { display: flex; flex-wrap: wrap; gap: .3rem 1rem; margin: .5rem 0 .2rem; color: var(--demo-text-2); font-size: .85em; }
figure.demo[data-demo="${NAME}"] .gcr-legend span { display: inline-flex; align-items: center; gap: .4rem; }
figure.demo[data-demo="${NAME}"] .gcr-legend svg { width: 34px; height: 10px; flex: none; }
figure.demo[data-demo="${NAME}"] .gcr-reads { display: flex; flex-direction: column; gap: .15rem; margin-top: .5rem; }
figure.demo[data-demo="${NAME}"] .gcr-reads .demo-readout { color: var(--demo-text-2); }
figure.demo[data-demo="${NAME}"] .gcr-reads .demo-readout-value { color: var(--demo-text); }
figure.demo[data-demo="${NAME}"] .demo-button:disabled { opacity: .5; cursor: default; }
`;

// col 0 = holders and roots, col 1 = objects
const NODES = [
  { id: 'weapon', name: 'UWeapon', col: 1, row: 0 },
  { id: 'world', name: 'World', col: 0, row: 1, holder: true, tag: 'root set' },
  { id: 'enemy', name: 'AEnemy', col: 1, row: 1 },
  { id: 'temp', name: 'UTempData', col: 1, row: 2 },
  { id: 'mgr', name: 'UManager', col: 0, row: 3, rootable: true },
  { id: 'buff', name: 'UBuff', col: 1, row: 3 },
  { id: 'fgc', name: 'FProjectileCache', col: 0, row: 4, holder: true, tag: 'FGCObject' },
  { id: 'mesh', name: 'UStaticMesh', col: 1, row: 4 },
  { id: 'strong', name: 'TStrongObjectPtr', col: 0, row: 5, holder: true, tag: 'holds UConfig' },
  { id: 'config', name: 'UConfig', col: 1, row: 5 },
];
const EDGES = [
  { id: 'world', from: 'world', to: 'enemy', kind: 'prop', pick: 'World -> AEnemy (UPROPERTY)' },
  { id: 'weapon', from: 'enemy', to: 'weapon', kind: 'prop', pick: 'AEnemy -> UWeapon (UPROPERTY)' },
  { id: 'raw', from: 'enemy', to: 'temp', kind: 'raw' },
  { id: 'weak', from: 'mgr', to: 'buff', kind: 'weak' },
  { id: 'fgc', from: 'fgc', to: 'mesh', kind: 'prop', pick: 'FProjectileCache stops reporting UStaticMesh' },
  { id: 'strong', from: 'strong', to: 'config', kind: 'prop', pick: 'TStrongObjectPtr Reset()' },
];
const PICKS = [
  { id: 'world', type: 'edge' }, { id: 'weapon', type: 'edge' },
  { id: 'root', type: 'root', pick: 'UManager RemoveFromRoot()' },
  { id: 'fgc', type: 'edge' }, { id: 'strong', type: 'edge' },
];
const byId = Object.fromEntries(NODES.map((n) => [n.id, n]));
const edgeById = Object.fromEntries(EDGES.map((e) => [e.id, e]));
const NODE_H = 42;

export function mount(stage, ctx) {
  const style = h('style', { text: CSS });
  stage.appendChild(style);

  const st = {
    cut: new Set(), rooted: true, alive: {}, depth: {}, shown: -1, phase: 'idle', ran: false,
    t: 0, order: [], purged: 0, maxDepth: 0,
  };
  const resetState = () => {
    st.cut.clear(); st.rooted = true; st.phase = 'idle'; st.ran = false; st.shown = -1; st.depth = {};
    for (const n of NODES) st.alive[n.id] = true;
    st.order = []; st.purged = 0;
  };
  resetState();

  const r = row(stage);
  const runBtn = button(r, 'Run GC', () => startGC());
  button(r, 'Reset', () => { loop.stop(); resetState(); sync(); });
  const sel = choice(r, 'Change', PICKS.map((p, i) => ({ value: String(i), label: '' })), '0', () => sync());
  const toggleBtn = button(r, 'Cut', () => toggle());
  const phaseOut = readout(r, 'GC phase');

  const svg = s('svg', { class: 'gcr-svg', role: 'img', 'aria-label': 'Object graph for the garbage collector mark phase' });
  stage.appendChild(svg);

  const legend = h('div', { class: 'gcr-legend' });
  const sw = (dash, cap, w) => s('svg', { viewBox: '0 0 34 10', 'aria-hidden': 'true' },
    s('line', { x1: 2, y1: 5, x2: 32, y2: 5, 'stroke-width': w, 'stroke-dasharray': dash, 'stroke-linecap': cap, style: 'stroke: var(--demo-text-2)' }));
  legend.append(
    h('span', {}, sw('', 'butt', 2), 'UPROPERTY, traced'),
    h('span', {}, sw('7 5', 'butt', 2), 'raw UObject*, not traced'),
    h('span', {}, sw('0.1 5', 'round', 3), 'TWeakObjectPtr, not traced'),
  );
  legend.append(h('span', {}, s('svg', { viewBox: '0 0 34 10', 'aria-hidden': 'true' },
    s('rect', { x: 2, y: 1, width: 30, height: 8, rx: 3, 'stroke-width': 2, style: 'fill: none; stroke: var(--demo-1)' })), 'root set'));
  legend.append(h('span', {}, s('svg', { viewBox: '0 0 34 10', 'aria-hidden': 'true' },
    s('rect', { x: 2, y: 1, width: 30, height: 8, rx: 3, 'stroke-width': 2, style: 'fill: color-mix(in srgb, var(--demo-3) 30%, var(--background)); stroke: var(--demo-3)' })), 'reached by mark'));
  stage.appendChild(legend);

  const reads = h('div', { class: 'gcr-reads' });
  stage.appendChild(reads);
  const rProp = readout(reads, 'UPROPERTY UWeapon* on AEnemy:');
  const rRaw = readout(reads, 'raw UTempData* on AEnemy:');
  const rWeak = readout(reads, 'TWeakObjectPtr<UBuff> on UManager:');

  let W = 0, narrow = false;
  const geo = (id) => {
    const n = byId[id];
    const nodeW = narrow ? 128 : 190;
    const gap = narrow ? 66 : 62;
    const x = n.col === 0 ? (narrow ? 0 : 16) : W - nodeW - (narrow ? 0 : 16);
    return { x, y: 4 + n.row * gap, w: nodeW, h: NODE_H };
  };

  const rooted = (n) => n.holder || (n.rootable && st.rooted);

  function toggle() {
    const p = PICKS[Number(sel.value)];
    if (st.phase === 'mark' || st.phase === 'purge') return;
    if (p.type === 'root') st.rooted = !st.rooted;
    else if (st.cut.has(p.id)) st.cut.delete(p.id); else st.cut.add(p.id);
    st.phase = 'idle'; st.shown = -1; st.depth = {}; st.order = [];
    sync();
  }

  // BFS over traced edges from the root set
  function computeDepth() {
    const d = {};
    const q = [];
    for (const n of NODES) if (st.alive[n.id] && rooted(n)) { d[n.id] = 0; q.push(n.id); }
    for (let i = 0; i < q.length; i++) {
      for (const e of EDGES) {
        if (e.from !== q[i] || e.kind !== 'prop' || st.cut.has(e.id) || !st.alive[e.to] || e.to in d) continue;
        d[e.to] = d[q[i]] + 1; q.push(e.to);
      }
    }
    return d;
  }

  function startGC() {
    if (st.phase === 'mark' || st.phase === 'purge') return;
    st.depth = computeDepth();
    st.maxDepth = Math.max(0, ...Object.values(st.depth));
    st.order = NODES.filter((n) => st.alive[n.id] && !(n.id in st.depth)).map((n) => n.id);
    st.purged = 0; st.t = 0; st.shown = 0; st.phase = 'mark'; st.ran = true;
    if (ctx.reducedMotion) { st.shown = st.maxDepth; finishPurge(); sync(); return; }
    loop.start(); sync();
  }
  function finishPurge() { for (const id of st.order) st.alive[id] = false; st.purged = st.order.length; st.phase = 'done'; }

  const STEP = 0.6, KILL = 0.45;
  const loop = {
    id: 0, last: 0,
    start() { if (!loop.id) { loop.last = 0; loop.id = requestAnimationFrame(loop.tick); } },
    stop() { cancelAnimationFrame(loop.id); loop.id = 0; },
    tick: (now) => {
      loop.id = requestAnimationFrame(loop.tick);
      const dt = loop.last ? Math.min((now - loop.last) / 1000, 0.1) : 0;
      loop.last = now;
      st.t += dt;
      if (st.phase === 'mark') {
        st.shown = Math.min(Math.floor(st.t / STEP), st.maxDepth);
        if (st.t > (st.maxDepth + 1.4) * STEP) { st.phase = 'purge'; st.t = 0; }
      } else if (st.phase === 'purge') {
        const k = Math.min(st.order.length, Math.floor(st.t / KILL));
        while (st.purged < k) st.alive[st.order[st.purged++]] = false;
        if (st.t > (st.order.length + 0.6) * KILL) finishPurge();
      }
      if (st.phase === 'done' || st.phase === 'idle') loop.stop();
      sync();
    },
  };

  const marked = (id) => id in st.depth && st.depth[id] <= st.shown && st.phase !== 'idle';

  function sync() {
    const busy = st.phase === 'mark' || st.phase === 'purge';
    runBtn.disabled = busy;
    sel.disabled = busy;
    const p = PICKS[Number(sel.value)];
    const state = p.type === 'root' ? !st.rooted : st.cut.has(p.id);
    PICKS.forEach((q, i) => {
      const cutNow = q.type === 'root' ? !st.rooted : st.cut.has(q.id);
      sel.options[i].textContent = (cutNow ? 'Restore: ' : 'Cut: ') + (q.pick || edgeById[q.id].pick);
    });
    const target = p.type === 'root' ? 'mgr' : edgeById[p.id].to;
    const holder = p.type === 'root' ? 'mgr' : edgeById[p.id].from;
    const dead = !st.alive[target] || !st.alive[holder];
    toggleBtn.textContent = state ? 'Restore' : 'Cut';
    toggleBtn.disabled = busy || dead;
    toggleBtn.title = dead ? 'The object is already freed. Press Reset.' : '';
    phaseOut.set(st.phase === 'idle' ? (st.ran ? 'idle, graph changed' : 'idle') : st.phase === 'done' ? 'done, ' + st.order.length + ' freed' : st.phase);

    const A = st.alive;
    rProp.set(!A.enemy ? 'AEnemy freed' : st.cut.has('weapon') ? (A.weapon ? 'reference cut' : 'reference cut, UWeapon freed') : A.weapon ? (st.ran ? 'UWeapon kept alive' : 'UWeapon alive') : 'UWeapon freed');
    rRaw.set(!A.enemy ? 'AEnemy freed' : A.temp ? 'points at UTempData, valid for now' : 'dangling, UTempData was freed');
    rWeak.set(!A.mgr ? 'UManager freed' : A.buff ? 'Get() returns UBuff' : 'Get() returns nullptr');
    render();
  }

  function render() {
    const gap = narrow ? 66 : 62;
    const H = 4 + 5 * gap + NODE_H + 4;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.style.height = H + 'px';
    const kids = [];
    for (const e of EDGES) {
      const a = geo(e.from), b = geo(e.to);
      const toAlive = st.alive[e.to];
      if (!st.alive[e.from]) continue;
      const cut = st.cut.has(e.id);
      let x1, y1, x2, y2;
      if (a.y === b.y) { x1 = a.x + a.w; y1 = a.y + a.h / 2; x2 = b.x; y2 = y1; }
      else if (b.y < a.y) { x1 = a.x + a.w / 2; y1 = a.y; x2 = x1; y2 = b.y + b.h; }
      else { x1 = a.x + a.w / 2; y1 = a.y + a.h; x2 = x1; y2 = b.y; }
      const dangling = e.kind === 'raw' && !toAlive;
      const nulled = e.kind === 'weak' && !toAlive;
      const traversed = e.kind === 'prop' && !cut && marked(e.to) && marked(e.from) && st.depth[e.to] === st.depth[e.from] + 1;
      let color = 'var(--demo-text-2)';
      if (traversed) color = 'var(--demo-3)';
      if (dangling) color = 'var(--demo-critical)';
      const dash = e.kind === 'raw' ? '7 5' : e.kind === 'weak' ? '0.1 5' : '';
      let label = '', lcol = 'var(--demo-text-2)';
      if (cut) label = 'cut';
      else if (dangling) { label = 'dangling'; lcol = 'var(--demo-critical)'; }
      else if (nulled) { label = 'null'; lcol = 'var(--demo-warning)'; }
      else if (e.kind === 'prop' && st.phase === 'done' && toAlive) { label = 'kept'; lcol = 'var(--demo-good)'; }
      const g = s('g', { opacity: cut ? 0.45 : 1 });
      g.append(s('line', { x1, y1, x2, y2, 'stroke-width': e.kind === 'weak' ? 3 : 2, 'stroke-dasharray': cut ? '2 6' : dash, 'stroke-linecap': e.kind === 'weak' && !cut ? 'round' : 'butt', style: 'stroke: ' + color }));
      if (!cut && toAlive) {
        const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1), px = -dy, py = dx, L = 9, Wd = 5;
        g.append(s('polygon', { points: x2 + ',' + y2 + ' ' + (x2 - dx * L + px * Wd) + ',' + (y2 - dy * L + py * Wd) + ' ' + (x2 - dx * L - px * Wd) + ',' + (y2 - dy * L - py * Wd), style: 'fill:' + color }));
      }
      kids.push(g);
      if (label) {
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, tw = label.length * 6.4 + 10;
        kids.push(s('rect', { x: mx - tw / 2, y: my - 9, width: tw, height: 18, rx: 4, style: 'fill: var(--demo-surface); stroke: ' + lcol + '; stroke-width: 1' }));
        kids.push(s('text', { class: 'gcr-badge', x: mx, y: my + 4.5, 'text-anchor': 'middle', 'font-size': 12, style: 'fill: ' + lcol, text: label }));
      }
      if (e.pick) {
        const hit = s('line', { class: 'gcr-hit', x1, y1, x2, y2, 'stroke-width': 18, style: 'stroke: transparent; pointer-events: stroke' });
        hit.addEventListener('click', () => { sel.value = String(PICKS.findIndex((q) => q.id === e.id)); toggle(); });
        kids.push(hit);
      }
    }
    for (const n of NODES) {
      const g0 = geo(n.id);
      const alive = st.alive[n.id];
      const root = alive && rooted(n);
      const m = alive && marked(n.id);
      let tag = n.tag || (n.id === 'enemy' ? 'AActor' : 'UObject');
      if (n.rootable) tag = st.rooted ? 'AddToRoot()' : 'not rooted';
      if (m && !n.holder) tag += ', reached';
      if (!alive) tag = 'freed';
      const g = s('g', { opacity: alive ? 1 : 0.6 });
      const fill = m ? 'color-mix(in srgb, var(--demo-3) 28%, var(--background))' : 'var(--background)';
      const strokeC = !alive ? 'var(--demo-text-2)' : m ? 'var(--demo-3)' : root ? 'var(--demo-1)' : 'var(--demo-text-2)';
      g.append(s('rect', { x: g0.x, y: g0.y, width: g0.w, height: g0.h, rx: 8, 'stroke-width': root || m ? 2 : 1.5, 'stroke-dasharray': alive ? '' : '5 4', style: 'fill: ' + (alive ? fill : 'none') + '; stroke: ' + strokeC }));
      g.append(s('text', { x: g0.x + 10, y: g0.y + 18, 'font-size': narrow ? 11 : 13, style: 'fill: var(--demo-text)', text: n.name }));
      g.append(s('text', { class: 'gcr-tag', x: g0.x + 10, y: g0.y + 34, 'font-size': 12, style: 'fill: var(--demo-text-2)', text: tag }));
      if (n.rootable && alive) {
        g.classList.add('gcr-hit');
        g.addEventListener('click', () => { sel.value = '2'; toggle(); });
      }
      kids.push(g);
    }
    svg.replaceChildren(...kids);
  }

  const ro = new ResizeObserver(() => {
    const w = Math.floor(stage.clientWidth - parseFloat(getComputedStyle(stage).paddingLeft) * 2);
    if (w < 100 || w === W) return;
    W = w; narrow = W < 520; sync();
  });
  ro.observe(stage);

  return {
    pause() { loop.stop(); },
    resume() { if (st.phase === 'mark' || st.phase === 'purge') loop.start(); },
    destroy() { loop.stop(); ro.disconnect(); style.remove(); },
  };
}
