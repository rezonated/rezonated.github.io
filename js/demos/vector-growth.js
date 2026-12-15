import { h, row, slider, check, canvas, cssVar } from './ui.js';

// Growth rules. need = size after the push, cap = current capacity.
const SERIES = [
  { key: 'msvc', name: 'MSVC 1.5x', slot: 1, next: (cap, need) => Math.max(cap + (cap >> 1), need) },
  { key: 'gcc', name: 'libstdc++, libc++ 2x', slot: 2, next: (cap, need) => Math.max(cap * 2, need) },
  // DefaultCalculateSlackGrow (UE 5.8, 64-bit, AGGRESSIVE_MEMORY_SAVING off). Allocator bin rounding is not modelled.
  { key: 'tarray', name: 'TArray', slot: 3, next: (cap, need) => (cap === 0 ? 4 : need + Math.floor(3 * need / 8) + 16) },
];
const RESERVE_SLOT = 4;

// Capacity changes: [size at which it grew, new capacity]. A push grows when size would pass capacity.
function steps(s, n) {
  const out = [];
  let cap = 0;
  for (let size = 1; size <= n; size++) {
    if (size > cap) { cap = s.next(cap, size); out.push([size, cap]); }
  }
  return out;
}

function stats(st, n) {
  let moved = 0, cap = 0;
  for (let i = 0; i < st.length; i++) { if (i > 0) moved += st[i][0] - 1; cap = st[i][1]; }
  return { reallocs: st.length, moved, unused: cap - n, cap };
}

const CSS = `
figure.demo[data-demo="vector-growth"] table { width: 100%; border-collapse: collapse; margin: 0 0 .5rem; font-size: .85em; }
figure.demo[data-demo="vector-growth"] th, figure.demo[data-demo="vector-growth"] td { padding: .15rem .4rem; text-align: right; border: 0; white-space: nowrap; }
figure.demo[data-demo="vector-growth"] th:first-child, figure.demo[data-demo="vector-growth"] td:first-child { text-align: left; white-space: normal; }
figure.demo[data-demo="vector-growth"] thead th { color: var(--demo-text-2); font-weight: 400; border-bottom: 1px solid var(--demo-border); }
figure.demo[data-demo="vector-growth"] td { font-family: var(--font-mono); }
figure.demo[data-demo="vector-growth"] td:first-child { font-family: inherit; }
figure.demo[data-demo="vector-growth"] .vg-sw { display: inline-block; width: 14px; height: 0; border-top: 2px solid; vertical-align: middle; margin-right: .4rem; }
figure.demo[data-demo="vector-growth"] .vg-note { color: var(--demo-text-2); font-size: .8em; margin: .4rem 0 0; }
`;

export function mount(stage) {
  const style = h('style', { text: CSS });
  stage.append(style);
  let N = 100, reserve = false, hover = -1;

  const r = row(stage);
  const sl = slider(r, { label: 'N pushes', min: 1, max: 500, value: N }, (v) => { N = v; update(); });
  check(r, 'reserve(N) first', false, (v) => { reserve = v; update(); });

  const tbody = h('tbody');
  const cells = SERIES.map((s) => {
    const td = [h('td'), h('td'), h('td')];
    tbody.append(h('tr', {},
      h('td', {}, h('span', { class: 'vg-sw', style: 'border-color: var(--demo-' + s.slot + ')' }), s.name), ...td));
    return td;
  });
  stage.append(h('table', {}, h('thead', {}, h('tr', {},
    h('th', { text: 'Growth rule' }), h('th', { text: 'Reallocs' }), h('th', { text: 'Relocated' }), h('th', { text: 'Unused' }))), tbody));

  const tip = h('div', { class: 'demo-tooltip', style: 'display:none' });
  const M = { l: 42, r: 10, t: 10, b: 40 };
  let data = [];
  const c = canvas(stage, { height: 250, draw });
  c.el.style.touchAction = 'pan-y';
  stage.append(tip);
  stage.append(h('p', { class: 'vg-note', text: 'Relocated counts elements moved or copied into a new block. TArray ignores allocator rounding and assumes the 64-bit defaults in UE 5.8.' }));

  function niceMax(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  function update() {
    data = SERIES.map((s) => { const st = steps(s, N); return { s, st, ...stats(st, N) }; });
    SERIES.forEach((s, i) => {
      const d = data[i];
      cells[i][0].textContent = reserve ? '1' : String(d.reallocs);
      cells[i][1].textContent = reserve ? '0' : String(d.moved);
      cells[i][2].textContent = reserve ? '0' : String(d.unused);
    });
    draw(c);
  }

  function capAt(d, size) {
    let cap = 0;
    for (const [s, cp] of d.st) { if (s <= size) cap = cp; else break; }
    return cap;
  }

  function draw({ ctx, w, h: H }) {
    if (!data.length) return;
    const text2 = cssVar(stage, '--demo-text-2'), grid = cssVar(stage, '--demo-grid'), txt = cssVar(stage, '--demo-text');
    const mono = cssVar(stage, '--font-mono') || 'monospace';
    ctx.clearRect(0, 0, w, H);
    const yTop = Math.max(...data.map((d) => d.cap), N);
    const ymax = niceMax(yTop * 1.05);
    const pw = w - M.l - M.r, ph = H - M.t - M.b;
    const X = (v) => M.l + (v / N) * pw, Y = (v) => M.t + ph - (v / ymax) * ph;
    ctx.font = '12px ' + mono;
    ctx.lineWidth = 1;
    ctx.strokeStyle = grid; ctx.fillStyle = text2;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const v = (ymax / 4) * i, y = Math.round(Y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(w - M.r, y); ctx.stroke();
      ctx.fillText(String(Math.round(v)), M.l - 6, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let i = 0; i <= 4; i++) { const v = Math.round((N / 4) * i); ctx.fillText(String(v), X((N / 4) * i), H - M.b + 6); }
    ctx.textAlign = 'right';
    ctx.fillText('size (elements pushed)', w - M.r, H - 16);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('capacity', M.l + 6, M.t + 11);
    // capacity = size reference
    ctx.setLineDash([4, 4]); ctx.strokeStyle = text2; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(0), Y(0)); ctx.lineTo(X(N), Y(N)); ctx.stroke();
    ctx.setLineDash([]);
    // step lines
    ctx.lineWidth = 2; ctx.lineJoin = 'round';
    data.forEach((d) => {
      ctx.globalAlpha = reserve ? 0.25 : 1;
      ctx.strokeStyle = cssVar(stage, '--demo-' + d.s.slot);
      ctx.beginPath();
      let prev = 0;
      ctx.moveTo(X(0), Y(0));
      for (const [s, cp] of d.st) { ctx.lineTo(X(s), Y(prev)); ctx.lineTo(X(s), Y(cp)); prev = cp; }
      ctx.lineTo(X(N), Y(prev));
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
    if (reserve) {
      ctx.strokeStyle = cssVar(stage, '--demo-' + RESERVE_SLOT);
      ctx.beginPath(); ctx.moveTo(X(0), Y(N)); ctx.lineTo(X(N), Y(N)); ctx.stroke();
      ctx.fillStyle = txt; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText('reserve(N): one allocation', M.l + 6, Y(N) - 5);
    }
    // hover
    if (hover >= 0) {
      const x = X(hover);
      ctx.strokeStyle = text2; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, M.t); ctx.lineTo(Math.round(x) + 0.5, M.t + ph); ctx.stroke();
      const surf = cssVar(stage, '--demo-surface');
      data.forEach((d) => {
        const cp = reserve ? N : capAt(d, hover);
        ctx.fillStyle = cssVar(stage, '--demo-' + (reserve ? RESERVE_SLOT : d.s.slot));
        ctx.strokeStyle = surf; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, Y(cp), 4, 0, 6.2832); ctx.fill(); ctx.stroke();
      });
    }
  }

  c.el.addEventListener('pointermove', (e) => {
    const rect = c.el.getBoundingClientRect();
    const pw = c.w - M.l - M.r;
    const v = Math.round(((e.clientX - rect.left - M.l) / pw) * N);
    if (v < 0 || v > N) { leave(); return; }
    hover = v;
    const lines = data.map((d) => d.s.name + ': ' + (reserve ? N : capAt(d, v)));
    tip.textContent = '';
    tip.append(h('div', { text: 'size ' + v }), ...lines.map((t) => h('div', { text: t })));
    tip.style.display = '';
    const sr = stage.getBoundingClientRect();
    const tw = tip.offsetWidth;
    let left = e.clientX - sr.left + 12;
    if (left + tw > sr.width - 4) left = e.clientX - sr.left - tw - 12;
    tip.style.left = Math.max(4, left) + 'px';
    tip.style.top = (e.clientY - sr.top - 10 - tip.offsetHeight) + 'px';
    draw(c);
  });
  function leave() { hover = -1; tip.style.display = 'none'; draw(c); }
  c.el.addEventListener('pointerleave', leave);

  update();
  return { destroy() { c.destroy(); style.remove(); } };
}
