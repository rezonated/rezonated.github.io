// Relevancy for one connection: legacy per-actor checks vs a Replication Graph grid gather.
import { h, row, button, check, readout, cssVar } from './ui.js';

const NAME = 'relevancy';
const WW = 1000, WH = 600, CELL = 100;          // world in m, RepGraph CellSize 100 m (10000 units)
const COLS = WW / CELL, ROWS = WH / CELL;
const STEP = 25;

const CSS = `
figure.demo[data-demo="relevancy"] .rv-legend { display: flex; flex-wrap: wrap; gap: .2rem 1rem; margin: 0 0 .5rem; font-size: .8em; color: var(--demo-text-2); }
figure.demo[data-demo="relevancy"] .rv-legend span { display: inline-flex; align-items: center; gap: .35rem; }
figure.demo[data-demo="relevancy"] .rv-legend svg { width: 14px; height: 14px; display: inline-block; }
figure.demo[data-demo="relevancy"] .rv-note { margin: .4rem 0 0; font-size: .8em; color: var(--demo-text-2); }
figure.demo[data-demo="relevancy"] .rv-pad { display: inline-flex; gap: .25rem; }
figure.demo[data-demo="relevancy"] .rv-pad .demo-button { min-width: 2.2rem; padding: .2rem .4rem; }
figure.demo[data-demo="relevancy"] canvas { touch-action: none; cursor: crosshair; }
figure.demo[data-demo="relevancy"] .demo-tooltip { white-space: normal; max-width: min(28rem, 100%); }
`;

// Type slots follow the page palette order: one color per actor type.
const TYPES = {
  char:  { slot: 1, label: 'Character', cull: 150, shape: 'circle' },
  pick:  { slot: 2, label: 'Pickup', cull: 50, shape: 'diamond' },
  veh:   { slot: 3, label: 'Vehicle', cull: 300, shape: 'square' },
  door:  { slot: 4, label: 'Door or chest', cull: 150, shape: 'bar' },
  pc:    { slot: 5, label: 'PlayerController', cull: 150, shape: 'tri' },
  zone:  { slot: 6, label: 'Storm zone', cull: 150, shape: 'hex' },
};

function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildActors() {
  const rand = rng(4307);
  const A = [];
  const add = (type, x, y, extra = {}) => A.push({ type, x, y, cull: TYPES[type].cull, name: TYPES[type].label + ' ' + (A.filter((a) => a.type === type).length + 1), ...extra });
  const chars = [[520, 240], [300, 380], [820, 150], [150, 120], [700, 480], [900, 410], [420, 90]];
  for (const [x, y] of chars) { add('char', x, y); add('pc', x + 14, y - 14, { ownerOnly: true }); }
  for (const [x, y] of [[180, 470], [650, 340], [880, 70], [60, 300]]) add('veh', x, y);
  add('zone', 930, 545, { always: true });
  add('door', 525, 190); add('door', 375, 215, { dormant: true });
  for (let i = 0; i < 16; i++) add('door', 40 + rand() * 920, 40 + rand() * 520, { dormant: i >= 5 });
  for (const [x, y] of [[478, 278], [418, 222], [395, 305]]) add('pick', x, y);
  for (let i = 0; i < 27; i++) add('pick', 30 + rand() * 940, 30 + rand() * 540);
  return A;
}

export function mount(stage) {
  if (!document.getElementById('demo-css-' + NAME)) document.head.append(h('style', { id: 'demo-css-' + NAME, text: CSS }));

  const actors = buildActors();
  const OFFMAP = 9; // GameState + 8 PlayerStates: bAlwaysRelevant, no position that matters
  const view = { x: 445, y: 255 };
  let grid = false, hover = null;

  // Controls
  const r1 = row(stage);
  const pad = r1.appendChild(h('span', { class: 'rv-pad' }));
  const nudge = (dx, dy) => { view.x = Math.max(0, Math.min(WW - 1, view.x + dx)); view.y = Math.max(0, Math.min(WH - 1, view.y + dy)); update(); };
  for (const [t, a, dx, dy] of [['←', 'Move viewpoint left', -STEP, 0], ['↑', 'Move viewpoint up', 0, -STEP], ['↓', 'Move viewpoint down', 0, STEP], ['→', 'Move viewpoint right', STEP, 0]])
    button(pad, t, () => nudge(dx, dy)).setAttribute('aria-label', a);
  check(r1, 'RepGraph grid', false, (v) => { grid = v; update(); });
  const r2 = row(stage);
  const oRel = readout(r2, 'relevant');
  const oLegacy = readout(r2, 'checked, legacy');
  const oGrid = readout(r2, 'checked, grid gather');

  const glyphSvg = (shape, style) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '-7 -7 14 14');
    svg.innerHTML = shapePath(shape, 5, style);
    return svg;
  };
  const legend = h('div', { class: 'rv-legend' });
  for (const k of Object.keys(TYPES)) legend.append(h('span', {}, glyphSvg(TYPES[k].shape, 'fill: var(--demo-' + TYPES[k].slot + '); stroke: var(--demo-' + TYPES[k].slot + ')'), TYPES[k].label));
  legend.append(
    h('span', {}, glyphSvg('circle', 'fill: var(--demo-text); stroke: var(--demo-text)'), 'filled: relevant'),
    h('span', {}, glyphSvg('circle', 'fill: none; stroke: var(--demo-text); stroke-width: 1.5'), 'outline: not relevant'),
    h('span', {}, glyphSvg('bar', 'fill: none; stroke: var(--demo-text-2); stroke-dasharray: 2 2'), 'grey dashed: dormant, not checked'));
  stage.append(legend);

  const wrap = stage.appendChild(h('div', { style: 'position: relative' }));
  const el = wrap.appendChild(h('canvas', { class: 'demo-canvas', role: 'img', 'aria-label': 'Top-down map of one connection: the viewpoint, actors with their NetCullDistanceSquared circles, and which actors are relevant, not relevant or dormant.' }));
  const tip = wrap.appendChild(h('div', { class: 'demo-tooltip', style: 'display: none' }));
  const note = stage.appendChild(h('p', { class: 'rv-note' }));
  const g = el.getContext('2d');
  let W = 0, H = 0, portrait = false, sc = 1;

  // World (m) to canvas px. Narrow screens show the map turned 90 degrees.
  const toS = (x, y) => portrait ? [(WH - y) * sc, x * sc] : [x * sc, y * sc];
  const toW = (px, py) => portrait ? [py / sc, WH - px / sc] : [px / sc, py / sc];

  function resize() {
    W = Math.max(1, Math.floor(wrap.clientWidth));
    portrait = W < 480;
    sc = portrait ? W / WH : W / WW;
    H = Math.round(portrait ? WW * sc : WH * sc);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    el.width = Math.floor(W * dpr); el.height = Math.floor(H * dpr);
    el.style.height = H + 'px';
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  const cellOf = (x, y) => [Math.min(COLS - 1, Math.max(0, Math.floor(x / CELL))), Math.min(ROWS - 1, Math.max(0, Math.floor(y / CELL)))];
  // RepGraph adds a spatialized actor to every cell its cull distance reaches (GetCellInfoForActor).
  const cellRange = (a) => [Math.max(0, Math.floor((a.x - a.cull) / CELL)), Math.max(0, Math.floor((a.y - a.cull) / CELL)),
    Math.min(COLS - 1, Math.floor((a.x + a.cull) / CELL)), Math.min(ROWS - 1, Math.floor((a.y + a.cull) / CELL))];

  function classify() {
    const [vcx, vcy] = cellOf(view.x, view.y);
    let rel = 0, legacy = 0, gathered = 0;
    for (const a of actors) {
      const d = Math.hypot(a.x - view.x, a.y - view.y);
      a.dist = d;
      if (a.dormant) { a.state = 'dormant'; a.why = 'dormant: off the active list, not checked. The client keeps the copy it has'; a.gathered = false; continue; }
      legacy++;
      if (a.always) { a.state = 'rel'; a.why = 'relevant: bAlwaysRelevant'; a.gathered = true; }
      else if (a.ownerOnly) { a.state = 'not'; a.why = 'not relevant: bOnlyRelevantToOwner, owned by another connection'; a.gathered = false; }
      else {
        a.state = d * d <= a.cull * a.cull ? 'rel' : 'not';
        a.why = a.state === 'rel' ? 'relevant: inside NetCullDistanceSquared' : 'not relevant: outside NetCullDistanceSquared';
        const [sx, sy, ex, ey] = cellRange(a);
        a.cells = (ex - sx + 1) * (ey - sy + 1);
        a.gathered = vcx >= sx && vcx <= ex && vcy >= sy && vcy <= ey;
      }
      if (a.state === 'rel') rel++;
      if (a.gathered) gathered++;
    }
    // Your pawn and PlayerController (owned by this connection) and the off-map always relevant actors.
    const own = 2;
    rel += own + OFFMAP; legacy += own + OFFMAP; gathered += own + OFFMAP;
    const total = actors.length + own + OFFMAP;
    oRel.set(rel + ' of ' + total);
    oLegacy.set(String(legacy));
    oGrid.set(String(gathered));
    note.textContent = 'Not drawn: GameState and 8 PlayerStates (bAlwaysRelevant) plus your pawn and PlayerController (owned by this connection). All are relevant and counted. ' +
      (grid ? 'The grid gathers only the cell the viewpoint is in. Each actor is listed in every cell its cull distance reaches.' : 'The legacy path runs IsNetRelevantFor on every actor that is not dormant.');
  }

  const C = {};
  function colors() { for (const n of ['--demo-1', '--demo-2', '--demo-3', '--demo-4', '--demo-5', '--demo-6', '--demo-7', '--demo-text', '--demo-text-2', '--demo-grid', '--demo-border']) C[n] = cssVar(stage, n); C.font = getComputedStyle(stage).fontFamily; }

  function glyph(a, x, y, r) {
    const t = TYPES[a.type], c = C['--demo-' + t.slot];
    g.beginPath(); tracePath(g, t.shape, x, y, r);
    if (a.state === 'dormant') { g.setLineDash([2, 2]); g.lineWidth = 1.5; g.strokeStyle = C['--demo-text-2']; g.stroke(); g.setLineDash([]); return; }
    if (a.state === 'rel') { g.fillStyle = c; g.fill(); g.lineWidth = 1.5; g.strokeStyle = 'rgb(30,30,30)'; g.stroke(); }
    else { g.lineWidth = 1.5; g.strokeStyle = c; g.stroke(); }
  }

  function draw() {
    if (!W) return;
    if (!C['--demo-1']) colors();
    g.clearRect(0, 0, W, H);
    g.strokeStyle = C['--demo-border']; g.lineWidth = 1; g.strokeRect(0.5, 0.5, W - 1, H - 1);
    const [vcx, vcy] = cellOf(view.x, view.y);
    if (grid) {
      const [ax, ay] = toS(vcx * CELL, vcy * CELL), [bx, by] = toS((vcx + 1) * CELL, (vcy + 1) * CELL);
      g.fillStyle = C['--demo-7']; g.globalAlpha = 0.18;
      g.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); g.globalAlpha = 1;
      g.strokeStyle = C['--demo-grid']; g.beginPath();
      for (let i = 1; i < COLS; i++) { const [x1, y1] = toS(i * CELL, 0), [x2, y2] = toS(i * CELL, WH); g.moveTo(x1, y1); g.lineTo(x2, y2); }
      for (let j = 1; j < ROWS; j++) { const [x1, y1] = toS(0, j * CELL), [x2, y2] = toS(WW, j * CELL); g.moveTo(x1, y1); g.lineTo(x2, y2); }
      g.stroke();
      g.strokeStyle = C['--demo-7']; g.lineWidth = 2; g.strokeRect(Math.min(ax, bx) + 1, Math.min(ay, by) + 1, Math.abs(bx - ax) - 2, Math.abs(by - ay) - 2);
      g.fillStyle = C['--demo-text']; g.font = '11px ' + C.font; g.textBaseline = 'bottom'; g.textAlign = 'left';
      g.fillText('gathered cell', Math.min(ax, bx) + 5, Math.max(ay, by) - 4);
      if (hover && hover.cells) {
        const [sx, sy, ex, ey] = cellRange(hover);
        const [px, py] = toS(sx * CELL, sy * CELL), [qx, qy] = toS((ex + 1) * CELL, (ey + 1) * CELL);
        g.setLineDash([4, 3]); g.lineWidth = 1.5; g.strokeStyle = C['--demo-' + TYPES[hover.type].slot];
        g.strokeRect(Math.min(px, qx), Math.min(py, qy), Math.abs(qx - px), Math.abs(qy - py)); g.setLineDash([]);
      }
    }
    // Cull circles for actors that go through the distance check.
    for (const a of actors) {
      if (a.always || a.ownerOnly || a.dormant) continue;
      const [x, y] = toS(a.x, a.y);
      g.beginPath(); g.arc(x, y, a.cull * sc, 0, Math.PI * 2);
      if (a.state === 'rel') { g.strokeStyle = C['--demo-' + TYPES[a.type].slot]; g.globalAlpha = 0.45; }
      else { g.strokeStyle = C['--demo-grid']; g.globalAlpha = 0.3; }
      if (grid && !a.gathered) g.globalAlpha *= 0.4;
      g.lineWidth = a === hover ? 2 : 1; g.stroke(); g.globalAlpha = 1;
    }
    const r = Math.max(4, Math.min(6, sc * 7));
    for (const a of actors) {
      const [x, y] = toS(a.x, a.y);
      g.globalAlpha = grid && !a.gathered && a.state !== 'dormant' ? 0.35 : 1;
      glyph(a, x, y, a.type === 'zone' ? r * 1.6 : r);
      g.globalAlpha = 1;
    }
    // Viewpoint.
    const [vx, vy] = toS(view.x, view.y);
    g.fillStyle = C['--demo-text']; g.strokeStyle = 'rgb(30,30,30)'; g.lineWidth = 2;
    g.beginPath(); g.arc(vx, vy, 7, 0, Math.PI * 2); g.fill(); g.stroke();
    g.beginPath(); g.arc(vx, vy, 12, 0, Math.PI * 2); g.strokeStyle = C['--demo-text']; g.lineWidth = 1.5; g.stroke();
    g.font = '12px ' + C.font; g.textBaseline = 'middle'; g.textAlign = vx > W - 50 ? 'right' : 'left';
    g.fillStyle = C['--demo-text']; g.fillText('you', vx + (vx > W - 50 ? -16 : 16), vy);
    // Scale bar.
    const [s0x] = toS(0, 0); const len = 100 * sc;
    g.strokeStyle = C['--demo-text-2']; g.lineWidth = 1; g.beginPath();
    g.moveTo(8, H - 10); g.lineTo(8 + len, H - 10); g.moveTo(8, H - 14); g.lineTo(8, H - 6); g.moveTo(8 + len, H - 14); g.lineTo(8 + len, H - 6); g.stroke();
    g.fillStyle = C['--demo-text-2']; g.font = '11px ' + C.font; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText('100 m', 12 + len, H - 4);
    void s0x;
  }

  function update() { classify(); draw(); showTip(); }

  let tipAt = null;
  function showTip() {
    if (!hover || !tipAt) { tip.style.display = 'none'; return; }
    const a = hover;
    const cullSq = (a.cull * 100) ** 2;
    const lines = [a.name, a.why];
    if (!a.always && !a.ownerOnly) lines.push('NetCullDistanceSquared ' + cullSq.toLocaleString('en-US') + ' (' + a.cull + ' m), distance ' + Math.round(a.dist) + ' m');
    if (grid && a.cells) lines.push('Listed in ' + a.cells + ' grid cells, ' + (a.gathered ? (a.state === 'rel' ? 'gathered' : 'gathered, then fails the distance check') : 'not gathered'));
    if (grid && a.always) lines.push('Always relevant node, gathered by every connection');
    tip.replaceChildren(...lines.map((s) => h('div', { text: s })));
    tip.style.display = 'block';
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.max(0, Math.min(W - tw, tipAt[0] + 14 + tw > W ? tipAt[0] - tw - 14 : tipAt[0] + 14)) + 'px';
    tip.style.top = Math.max(0, Math.min(H - th, tipAt[1] + 14)) + 'px';
  }

  let dragging = false;
  const local = (e) => { const b = el.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const moveTo = (p) => { const [x, y] = toW(p[0], p[1]); view.x = Math.max(0, Math.min(WW - 1, x)); view.y = Math.max(0, Math.min(WH - 1, y)); };
  el.addEventListener('pointerdown', (e) => { dragging = true; el.setPointerCapture(e.pointerId); hover = null; tipAt = null; moveTo(local(e)); update(); });
  el.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (dragging) { moveTo(p); update(); return; }
    let best = null, bd = 12;
    for (const a of actors) { const [x, y] = toS(a.x, a.y); const d = Math.hypot(x - p[0], y - p[1]); if (d < bd) { bd = d; best = a; } }
    if (best !== hover || best) { hover = best; tipAt = p; draw(); showTip(); }
  });
  const end = () => { dragging = false; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', () => { if (!dragging) { hover = null; tipAt = null; draw(); showTip(); } });

  const ro = new ResizeObserver(resize);
  ro.observe(wrap);
  classify(); resize();
  return { destroy() { ro.disconnect(); } };
}

function shapePath(shape, r, style) {
  const pts = polyPoints(shape, 0, 0, r);
  if (shape === 'circle') return '<circle r="' + r + '" style="' + style + '"/>';
  return '<polygon points="' + pts.map((p) => p.join(',')).join(' ') + '" style="' + style + '"/>';
}

function polyPoints(shape, x, y, r) {
  switch (shape) {
    case 'diamond': return [[x, y - r * 1.2], [x + r, y], [x, y + r * 1.2], [x - r, y]];
    case 'square': return [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]];
    case 'bar': return [[x - r * 1.2, y - r * 0.55], [x + r * 1.2, y - r * 0.55], [x + r * 1.2, y + r * 0.55], [x - r * 1.2, y + r * 0.55]];
    case 'tri': return [[x, y - r * 1.1], [x + r, y + r * 0.8], [x - r, y + r * 0.8]];
    case 'hex': { const p = []; for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; p.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); } return p; }
    default: return [];
  }
}

function tracePath(g, shape, x, y, r) {
  if (shape === 'circle') { g.arc(x, y, r, 0, Math.PI * 2); return; }
  const p = polyPoints(shape, x, y, r);
  g.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i < p.length; i++) g.lineTo(p[i][0], p[i][1]);
  g.closePath();
}
