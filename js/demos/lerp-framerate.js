import { h, row, slider, choice, canvas, cssVar, onTheme } from './ui.js';

// Position of a value chasing Target = 100 from 0 over one second, updated once per frame.
const NAME = 'lerp-framerate';
const FPS = [30, 60, 144];
const T_READ = 0.5; // a time where every frame rate has a frame (15, 30, 72)

const CSS = `
figure.demo[data-demo="${NAME}"] .lf-legend { display: flex; flex-wrap: wrap; gap: .3rem 1.1rem; align-items: center; margin: 0 0 .4rem; font-size: .85em; color: var(--demo-text-2); }
figure.demo[data-demo="${NAME}"] .lf-key { display: inline-flex; align-items: center; gap: .4rem; }
figure.demo[data-demo="${NAME}"] .lf-sw { width: 16px; height: 0; border-top: 2px solid; }
figure.demo[data-demo="${NAME}"] .lf-num { font-family: var(--font-mono); color: var(--demo-text); }
figure.demo[data-demo="${NAME}"] .demo-canvas { touch-action: pan-y; cursor: crosshair; }
figure.demo[data-demo="${NAME}"] .demo-tooltip { font-family: var(--font-mono); line-height: 1.5; }
`;

// alpha per frame for each mode. FInterpTo clamps DeltaTime * InterpSpeed to [0, 1].
function alphaFor(mode, speed, dt) {
  if (mode === 'fixed') return 0.1;
  if (mode === 'interp') return Math.min(Math.max(dt * speed, 0), 1);
  return 1 - Math.exp(-speed * dt);
}

export function mount(stage) {
  stage.appendChild(h('style', { text: CSS }));
  let mode = 'fixed', speed = 5, hoverT = -1;
  const vals = FPS.map((f) => new Float64Array(f + 1));

  const compute = () => {
    FPS.forEach((f, i) => {
      const v = vals[i], a = alphaFor(mode, speed, 1 / f);
      v[0] = 0;
      for (let n = 1; n <= f; n++) v[n] = v[n - 1] + (100 - v[n - 1]) * a; // FMath::Lerp(Current, Target, Alpha)
    });
  };

  const r = row(stage);
  choice(r, 'Lerp', [
    { value: 'fixed', label: 'Alpha 0.1 per frame' },
    { value: 'interp', label: 'FInterpTo' },
    { value: 'exp', label: 'Alpha 1 - exp(-Speed x dt)' },
  ], mode, (v) => { mode = v; sp.input.disabled = mode === 'fixed'; update(); });
  const sp = slider(r, { label: 'Speed', min: 1, max: 30, step: 1, value: speed, fmt: (v) => v + ' /s' }, (v) => { speed = v; update(); });
  sp.input.disabled = true;

  const legend = stage.appendChild(h('div', { class: 'lf-legend' }));
  legend.appendChild(h('span', { text: 'Value at ' + T_READ + ' s:' }));
  const nums = FPS.map((f, i) => {
    const num = h('span', { class: 'lf-num' });
    legend.appendChild(h('span', { class: 'lf-key' }, h('span', { class: 'lf-sw', style: 'border-color: var(--demo-' + (i + 1) + ')' }), h('span', { text: f + ' FPS' }), num));
    return num;
  });

  const H = 300, M = { l: 38, r: 12, t: 24, b: 30 };
  const tip = h('div', { class: 'demo-tooltip', style: 'display: none' });
  let geo = null;
  const c = canvas(stage, { height: H, draw: (st) => draw(st) });
  stage.appendChild(tip);

  function draw({ ctx, w }) {
    const pw = w - M.l - M.r, ph = H - M.t - M.b;
    const X = (t) => M.l + t * pw, Y = (v) => M.t + (1 - v / 100) * ph;
    geo = { X, pw };
    const text2 = cssVar(stage, '--demo-text-2'), grid = cssVar(stage, '--demo-grid');
    ctx.clearRect(0, 0, w, H);
    ctx.font = '12px ' + (cssVar(stage, '--font-mono') || 'monospace');
    ctx.lineWidth = 1;
    ctx.strokeStyle = grid; ctx.fillStyle = text2;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let v = 0; v <= 100; v += 25) {
      ctx.beginPath(); ctx.moveTo(M.l, Y(v) + .5); ctx.lineTo(w - M.r, Y(v) + .5); ctx.stroke();
      ctx.fillText(String(v), M.l - 6, Y(v));
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let t = 0; t <= 1.0001; t += 0.25) ctx.fillText((t === 0 ? '0' : t.toFixed(2).replace(/0$/, '')) + ' s', Math.min(X(t), w - M.r - 14), H - M.b + 8);
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('Current (Target = 100)', 4, M.t - 8);
    ctx.lineWidth = 2; ctx.lineJoin = 'round';
    FPS.forEach((f, i) => {
      const v = vals[i];
      ctx.strokeStyle = cssVar(stage, '--demo-' + (i + 1));
      ctx.beginPath(); ctx.moveTo(X(0), Y(v[0]));
      for (let n = 1; n <= f; n++) { const x = X(n / f); ctx.lineTo(x, Y(v[n - 1])); ctx.lineTo(x, Y(v[n])); }
      ctx.stroke();
    });
    if (hoverT >= 0) {
      ctx.strokeStyle = text2; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(X(hoverT) + .5, M.t); ctx.lineTo(X(hoverT) + .5, H - M.b); ctx.stroke();
    }
  }

  const valueAt = (i, t) => { const f = FPS[i], n = Math.min(f, Math.floor(t * f + 1e-9)); return [vals[i][n], n]; };

  function update() {
    compute();
    FPS.forEach((f, i) => { nums[i].textContent = vals[i][Math.round(T_READ * f)].toFixed(1); });
    c.draw ? c.draw(c) : draw(c);
  }
  c.draw = draw;

  c.el.addEventListener('pointermove', (e) => {
    if (!geo) return;
    const rect = c.el.getBoundingClientRect();
    const t = (e.clientX - rect.left - M.l) / geo.pw;
    if (t < 0 || t > 1) { hide(); return; }
    hoverT = t; draw(c);
    tip.replaceChildren(h('div', { text: 't = ' + t.toFixed(3) + ' s' }), ...FPS.map((f, i) => {
      const [v, n] = valueAt(i, t);
      return h('div', {}, h('span', { class: 'lf-sw', style: 'display: inline-block; vertical-align: middle; margin-right: .4rem; border-color: var(--demo-' + (i + 1) + ')' }), f + ' FPS: ' + v.toFixed(1) + ' (frame ' + n + ')');
    }));
    tip.style.display = 'block';
    const sr = stage.getBoundingClientRect(), tw = tip.offsetWidth;
    let x = e.clientX - sr.left + 14;
    if (x + tw > sr.width - 4) x = e.clientX - sr.left - tw - 14;
    tip.style.left = Math.max(4, x) + 'px';
    tip.style.top = (rect.top - sr.top + 20) + 'px';
  });
  const hide = () => { hoverT = -1; tip.style.display = 'none'; draw(c); };
  c.el.addEventListener('pointerleave', hide);

  const offTheme = onTheme(() => draw(c));
  update();
  return { destroy() { c.destroy(); offTheme(); } };
}