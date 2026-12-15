import { h, row, slider, choice, readout, canvas, cssVar, onTheme } from './ui.js';

const NAME = 'frame-budget';
const CSS = `
figure.demo[data-demo="${NAME}"] .fb-legend { display: flex; flex-wrap: wrap; gap: .2rem 1rem; margin: 0 0 .4rem; color: var(--demo-text-2); font-size: .85em; }
figure.demo[data-demo="${NAME}"] .fb-legend span { display: inline-flex; align-items: center; gap: .4rem; }
figure.demo[data-demo="${NAME}"] .fb-legend i { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
figure.demo[data-demo="${NAME}"] .fb-reads { display: flex; flex-wrap: wrap; gap: .2rem 1.2rem; margin-top: .6rem; }
figure.demo[data-demo="${NAME}"] .demo-canvas { touch-action: none; cursor: crosshair; }
figure.demo[data-demo="${NAME}"] .demo-tooltip { white-space: normal; max-width: min(24rem, calc(100% - 8px)); z-index: 2; }
figure.demo[data-demo="${NAME}"] .fb-over { color: var(--demo-critical); }
figure.demo[data-demo="${NAME}"] .fb-ok { color: var(--demo-good); }
`;

const FRAMES = 60;
const START = 5;     // frame where the heavy job is queued
const BASE_MS = 9;   // typical frame without the job
const CH = 260;

// Fixed pseudo-random baseline so the chart does not change between reloads.
const base = new Float32Array(FRAMES);
{ let x = 7; for (let i = 0; i < FRAMES; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; base[i] = BASE_MS - 1.2 + (x % 240) / 100; } }

let BASE_MAX = 0;
for (const v of base) BASE_MAX = Math.max(BASE_MAX, v);
const niceStep = (max) => (max <= 40 ? 10 : max <= 100 ? 20 : 50);

export function mount(stage) {
  const style = h('style', { text: CSS });
  stage.appendChild(style);

  const st = { job: 40, budget: 2, sliced: false, line: 1000 / 60 };
  const work = new Float32Array(FRAMES); // job ms in each frame
  const total = new Float32Array(FRAMES);
  let hover = -1, worst = 0, over = 0, finish = 0;

  const r = row(stage);
  choice(r, 'Job runs', [{ value: 'one', label: 'in one frame' }, { value: 'sliced', label: 'time-sliced' }], 'one', (v) => { st.sliced = v === 'sliced'; update(); });
  slider(r, { label: 'Job', min: 10, max: 100, step: 5, value: st.job, fmt: (v) => v + ' ms' }, (v) => { st.job = v; update(); });
  slider(r, { label: 'Slice budget', min: 1, max: 8, step: 0.5, value: st.budget, fmt: (v) => v.toFixed(1) + ' ms' }, (v) => { st.budget = v; update(); });
  choice(r, 'Frame budget', [{ value: '60', label: '16.67 ms (60 fps)' }, { value: '30', label: '33.3 ms (30 fps)' }], '60', (v) => { st.line = 1000 / Number(v); update(); });

  const legend = h('div', { class: 'fb-legend' },
    h('span', {}, h('i', { style: 'background: var(--demo-1)' }), 'normal frame work'),
    h('span', {}, h('i', { style: 'background: var(--demo-2)' }), 'heavy job'),
  );
  stage.appendChild(legend);

  const tip = h('div', { class: 'demo-tooltip' });
  tip.hidden = true;
  let c = null;
  c = canvas(stage, { height: CH, draw: () => draw() });
  stage.appendChild(tip);

  const reads = h('div', { class: 'fb-reads' });
  stage.appendChild(reads);
  const rWorst = readout(reads, 'Worst frame');
  const rOver = readout(reads, 'Frames over budget');
  const rDone = readout(reads, 'Frames to finish the job');

  function update() {
    work.fill(0);
    let left = st.job, i = START, n = 0;
    while (left > 0) {
      const w = st.sliced ? Math.min(st.budget, left) : left;
      if (i < FRAMES) work[i] = w;
      left -= w; i++; n++;
    }
    finish = n;
    worst = 0; over = 0;
    for (let k = 0; k < FRAMES; k++) {
      total[k] = base[k] + work[k];
      if (total[k] > worst) worst = total[k];
      if (total[k] > st.line) over++;
    }
    rWorst.set(worst.toFixed(1) + ' ms' + (worst > st.line ? ', over budget' : ', within budget'));
    rOver.set(String(over));
    rDone.set(String(finish));
    draw();
  }

  const M = { l: 38, r: 8, t: 10, b: 24 };
  function layout() {
    const w = c.w, pw = w - M.l - M.r, ph = CH - M.t - M.b;
    const yMax = Math.max((BASE_MAX + st.job) * 1.05, st.line * 1.3, 25); // fixed per job size so toggling modes keeps the scale
    return { w, pw, ph, yMax, step: pw / FRAMES, y: (v) => M.t + ph * (1 - v / yMax) };
  }

  function draw() {
    if (!c || !c.w) return;
    const { ctx } = c;
    const L = layout();
    const text2 = cssVar(stage, '--demo-text-2'), textC = cssVar(stage, '--demo-text');
    const grid = cssVar(stage, '--demo-grid'), c1 = cssVar(stage, '--demo-1'), c2 = cssVar(stage, '--demo-2');
    ctx.clearRect(0, 0, c.w, CH);
    ctx.font = '11px ' + (cssVar(stage, '--font-mono') || 'monospace');
    ctx.textBaseline = 'middle';
    // grid and y labels
    const ts = niceStep(L.yMax);
    ctx.lineWidth = 1; ctx.strokeStyle = grid; ctx.fillStyle = text2; ctx.textAlign = 'right';
    for (let v = 0; v <= L.yMax; v += ts) {
      const y = Math.round(L.y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(c.w - M.r, y); ctx.stroke();
      ctx.fillText(String(v), M.l - 6, y);
    }
    ctx.textAlign = 'left'; ctx.fillText('ms', 2, M.t - 2);
    // x labels
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let f = 0; f < FRAMES; f += 10) ctx.fillText(String(f), M.l + (f + 0.5) * L.step, CH - M.b + 6);
    ctx.textAlign = 'right'; ctx.fillText('frame', c.w - M.r, CH - 12);
    // bars
    const gap = L.step > 8 ? 2 : 1;
    const bw = Math.max(1, L.step - gap);
    const y0 = L.y(0);
    for (let k = 0; k < FRAMES; k++) {
      const x = M.l + k * L.step + gap / 2;
      const yb = L.y(base[k]), yt = L.y(total[k]);
      ctx.fillStyle = c1; ctx.fillRect(x, yb, bw, y0 - yb);
      if (work[k] > 0) { ctx.fillStyle = c2; ctx.fillRect(x, yt, bw, yb - yt - 1); }
      if (k === hover) { ctx.strokeStyle = textC; ctx.lineWidth = 1.5; ctx.strokeRect(x - 0.5, yt - 0.5, bw + 1, y0 - yt + 1); }
    }
    // budget line
    const by = L.y(st.line);
    ctx.strokeStyle = text2; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(M.l, by); ctx.lineTo(c.w - M.r, by); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = textC; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('budget ' + st.line.toFixed(2) + ' ms', c.w - M.r - 2, by - 4);
  }

  function pick(ev) {
    const rect = c.el.getBoundingClientRect();
    const L = layout();
    const px = ev.clientX - rect.left;
    const k = Math.floor((px - M.l) / L.step);
    if (k < 0 || k >= FRAMES) { hover = -1; tip.hidden = true; draw(); return; }
    hover = k;
    const t = total[k];
    tip.textContent = 'Frame ' + k + ': ' + t.toFixed(1) + ' ms' + (work[k] > 0 ? ' (' + base[k].toFixed(1) + ' normal + ' + work[k].toFixed(1) + ' job)' : '') + (t > st.line ? ', ' + (t - st.line).toFixed(1) + ' ms over' : ', within budget');
    tip.hidden = false;
    const sx = c.el.offsetLeft + px, sy = c.el.offsetTop + L.y(t);
    const tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(sx - tw / 2, stage.clientWidth - tw)) + 'px';
    tip.style.top = Math.max(0, sy - tip.offsetHeight - 8) + 'px';
    draw();
  }
  c.el.addEventListener('pointermove', pick);
  c.el.addEventListener('pointerdown', pick);
  c.el.addEventListener('pointerleave', () => { hover = -1; tip.hidden = true; draw(); });

  const off = onTheme(draw);
  update();
  return { destroy() { off(); c.destroy(); style.remove(); } };
}