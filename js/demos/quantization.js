import { h, row, slider, choice, readout, canvas, cssVar, onTheme } from './ui.js';

// Numbers checked against UE 5.8: NetSerialization.h (SerializePackedVector, SerializeFixedVector),
// QuantizedVectorSerialization.cpp (7-bit header, signed bit count shared by x, y, z) and Rotator.h (CompressAxisToByte).
const roundAway = (x) => Math.sign(x) * Math.floor(Math.abs(x) + 0.5);
const signedBits = (n) => { const m = n < 0 ? -n - 1 : n; return m === 0 ? 1 : 33 - Math.clz32(m); };
const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

const PRESETS = {
  q1:   { label: 'FVector_NetQuantize', kind: 'scale', scale: 1, min: 0, max: 5000, def: 1234.567, vstep: 0.05, unit: 'cm' },
  q10:  { label: 'FVector_NetQuantize10', kind: 'scale', scale: 10, min: 0, max: 5000, def: 1234.567, vstep: 0.005, unit: 'cm' },
  q100: { label: 'FVector_NetQuantize100', kind: 'scale', scale: 100, min: 0, max: 5000, def: 1234.567, vstep: 0.0005, unit: 'cm' },
  norm: { label: 'FVector_NetQuantizeNormal', kind: 'fixed', scale: 32767, min: -1, max: 1, def: 0.123456, vstep: 0.000001, unit: '' },
  rot:  { label: 'FRotator compressed', kind: 'byte', min: 0, max: 360, def: 100, vstep: 0.05, unit: 'deg' },
  bits: { label: 'Your own: 0 to 1 in N bits', kind: 'bits', min: 0, max: 1, def: 0.37, vstep: 0.0001, unit: '' },
};

export function mount(stage) {
  stage.appendChild(h('style', { text:
    'figure.demo[data-demo="quantization"] .qz-wrap{position:relative}' +
    'figure.demo[data-demo="quantization"] canvas{touch-action:pan-y}' +
    'figure.demo[data-demo="quantization"] input[type=range]{width:min(15rem,max(6rem,calc(100vw - 15rem)))}' +
    'figure.demo[data-demo="quantization"] .demo-slider span{white-space:nowrap}' +
    'figure.demo[data-demo="quantization"] .qz-stats{display:flex;flex-wrap:wrap;gap:.2rem 1.2rem;margin:.5rem 0 0}' +
    'figure.demo[data-demo="quantization"] .qz-legend{display:flex;flex-wrap:wrap;gap:.2rem 1rem;margin:.2rem 0 .3rem;font-size:.85em;color:var(--demo-text-2)}' +
    'figure.demo[data-demo="quantization"] .qz-sw{display:inline-block;width:18px;height:0;border-top:2px solid;vertical-align:middle;margin-right:.35rem}' }));

  let key = 'q100', P = PRESETS[key], bitsN = 8, v = P.def;

  // quantize(x) -> decoded value, and info about the encoding of x.
  const levels = () => 2 ** bitsN - 1;
  const quant = (x) => {
    switch (P.kind) {
      case 'scale': return roundAway(x * P.scale) / P.scale;
      case 'fixed': return Math.max(-32767, Math.min(32767, Math.floor(x * P.scale + 0.5))) / P.scale;
      case 'byte': return (Math.round(x * 256 / 360) & 255) * 360 / 256;
      default: return Math.round(x * levels()) / levels();
    }
  };
  const stepOf = () => (P.kind === 'scale' || P.kind === 'fixed' ? 1 / P.scale : P.kind === 'byte' ? 360 / 256 : 1 / levels());
  const errOf = (x) => { const e = quant(x) - x; return P.kind === 'byte' ? wrap180(e) : e; };
  const compBits = (x) => {
    if (P.kind === 'scale') return signedBits(roundAway(x * P.scale));
    if (P.kind === 'fixed') return 16;
    if (P.kind === 'byte') return (Math.round(x * 256 / 360) & 255) === 0 ? 1 : 9;
    return bitsN;
  };
  // axisDec: decimals that name a level exactly. decOf: decimals for values and errors.
  const axisDec = () => (P.kind === 'scale' ? Math.round(Math.log10(P.scale)) : P.kind === 'fixed' ? 5 : P.kind === 'byte' ? 2 : Math.ceil(Math.log10(levels())) + 1);
  const decOf = () => axisDec() + 2;
  const fx = (x, d) => (Math.abs(x) < 0.5 * 10 ** -d ? 0 : x).toFixed(d);
  const fs = (x, d) => (x >= 0 ? '+' : '-') + Math.abs(x).toFixed(d);

  const r1 = row(stage);
  const sel = choice(r1, 'Type', Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.label })), key, (k) => { key = k; P = PRESETS[k]; applyPreset(); });
  const r2 = row(stage);
  const vs = slider(r2, { label: 'Value', min: P.min, max: P.max, step: P.vstep, value: v, fmt: (x) => fx(x, decOf()) }, (x) => { v = x; update(); });
  const bs = slider(r2, { label: 'Bits', min: 1, max: 16, step: 1, value: bitsN }, (x) => { bitsN = x; syncSlider(); update(); });
  const legend = stage.appendChild(h('div', { class: 'qz-legend' },
    h('span', {}, h('i', { class: 'qz-sw', style: 'border-top-style:dashed;border-color:var(--demo-text-2)' }), 'exact value'),
    h('span', {}, h('i', { class: 'qz-sw', style: 'border-color:var(--demo-1)' }), 'quantized value'),
    h('span', {}, h('i', { class: 'qz-sw', style: 'border-color:var(--demo-2)' }), 'error (quantized minus exact)')));
  const wrap = stage.appendChild(h('div', { class: 'qz-wrap' }));
  const tip = wrap.appendChild(h('div', { class: 'demo-tooltip', style: 'display:none' }));
  const st1 = stage.appendChild(h('div', { class: 'qz-stats' }));
  const rdVal = readout(st1, 'Value'), rdQ = readout(st1, 'Quantized'), rdErr = readout(st1, 'Error'), rdStep = readout(st1, 'Step');
  const st2 = stage.appendChild(h('div', { class: 'qz-stats' }));
  const rdBits = readout(st2, 'Bits'), rdWire = readout(st2, 'On the wire');

  function syncSlider() { vs.input.step = P.kind === 'bits' ? String(stepOf() / 20) : String(P.vstep); }
  function applyPreset() {
    vs.input.min = String(P.min); vs.input.max = String(P.max);
    bs.input.disabled = P.kind !== 'bits';
    bs.input.closest('label').style.opacity = P.kind === 'bits' ? '1' : '.4';
    v = P.def; syncSlider(); vs.set(v); update();
  }

  const H = 330;
  let col, mono, hoverX = null;
  const readCols = () => {
    col = { text: cssVar(stage, '--demo-text'), text2: cssVar(stage, '--demo-text-2'), grid: cssVar(stage, '--demo-grid'), q: cssVar(stage, '--demo-1'), e: cssVar(stage, '--demo-2'), surface: cssVar(stage, '--demo-surface') };
    mono = cssVar(stage, '--font-mono') || 'ui-monospace, Consolas, monospace';
  };

  const win = () => {
    const step = stepOf();
    if (8 * step >= P.max - P.min) return { lo: P.min, hi: P.max, step };
    let lo = v - 4 * step, hi = v + 4 * step;
    if (lo < P.min) { lo = P.min; hi = lo + 8 * step; }
    if (hi > P.max) { hi = P.max; lo = hi - 8 * step; }
    return { lo, hi, step };
  };
  const L = { x0: 66, y0a: 8, y1a: 128, y0b: 162, y1b: 262 };

  const draw = ({ ctx: c, w }) => {
    if (!col) readCols();
    const { lo, hi, step } = win();
    const x1 = w - 18, pw = x1 - L.x0;
    const X = (val) => L.x0 + (val - lo) / (hi - lo) * pw;
    const d = axisDec();
    c.clearRect(0, 0, w, H);
    c.font = '11px ' + mono; c.textBaseline = 'middle';
    // vertical grid at quantization levels, labels on the bottom axis every second level
    const k0 = Math.ceil(lo / step - 1e-9), k1 = Math.floor(hi / step + 1e-9);
    c.strokeStyle = col.grid; c.lineWidth = 1;
    for (let k = k0; k <= k1; k++) {
      const x = Math.round(X(k * step)) + 0.5;
      for (const [a, b] of [[L.y0a, L.y1a], [L.y0b, L.y1b]]) { c.beginPath(); c.moveTo(x, a); c.lineTo(x, b); c.stroke(); }
    }
    // panel frames and horizontal baselines
    const yB = (e) => L.y0b + (L.y1b - L.y0b) / 2 - e / (0.6 * step) * ((L.y1b - L.y0b) / 2);
    const yA = (val) => L.y1a - (val - lo) / (hi - lo) * (L.y1a - L.y0a);
    c.beginPath(); c.moveTo(L.x0, yB(0) + 0.5); c.lineTo(x1, yB(0) + 0.5); c.moveTo(L.x0, L.y1a + 0.5); c.lineTo(x1, L.y1a + 0.5); c.stroke();
    // labels
    c.fillStyle = col.text2; c.textAlign = 'center';
    for (let k = k0; k <= k1; k++) if ((k - k0) % 2 === 0) c.fillText(fx(k * step, d), X(k * step), L.y1b + 14);
    c.textAlign = 'right';
    c.fillText(fx(hi, d), L.x0 - 6, L.y0a + 4); c.fillText(fx(lo, d), L.x0 - 6, L.y1a - 4);
    c.fillText('+' + fx(step / 2, d + 1), L.x0 - 6, yB(step / 2)); c.fillText('0', L.x0 - 6, yB(0)); c.fillText('-' + fx(step / 2, d + 1), L.x0 - 6, yB(-step / 2));
    c.textAlign = 'left';
    c.fillText('Decoded value', L.x0 + 4, L.y0a + 8);
    c.fillText('Error', L.x0 + 4, L.y0b + 8);
    c.textAlign = 'center'; c.fillText('exact value being sent', L.x0 + pw / 2, L.y1b + 32);
    // exact value line
    c.setLineDash([5, 4]); c.strokeStyle = col.text2; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(L.x0, yA(lo)); c.lineTo(x1, yA(hi)); c.stroke(); c.setLineDash([]);
    // quantized staircase and error sawtooth, sampled per pixel column
    c.lineJoin = 'round'; c.lineWidth = 2;
    for (const pass of [0, 1]) {
      c.save(); c.beginPath(); c.rect(L.x0, pass ? L.y0b : L.y0a, pw, pass ? L.y1b - L.y0b : L.y1a - L.y0a); c.clip();
      c.strokeStyle = pass ? col.e : col.q; c.beginPath();
      let prev = null;
      for (let px = 0; px <= pw; px++) {
        const xv = lo + px / pw * (hi - lo);
        const yv = pass ? yB(errOf(xv)) : yA(quant(xv));
        if (prev === null || Math.abs(yv - prev) > (L.y1a - L.y0a) * 0.6) c.moveTo(L.x0 + px, yv); else c.lineTo(L.x0 + px, yv);
        prev = yv;
      }
      c.stroke(); c.restore();
    }
    // current value markers
    const cx = X(v);
    for (const [y, f] of [[yA(quant(v)), col.q], [yB(errOf(v)), col.e]]) {
      c.fillStyle = f; c.strokeStyle = col.surface; c.lineWidth = 2; c.beginPath(); c.arc(cx, y, 5, 0, 6.2832); c.fill(); c.stroke();
    }
    // hover crosshair
    if (hoverX !== null) {
      c.strokeStyle = col.text2; c.lineWidth = 1; c.beginPath(); c.moveTo(hoverX + 0.5, L.y0a); c.lineTo(hoverX + 0.5, L.y1b); c.stroke();
    }
  };

  const cv = canvas(wrap, { height: H, draw });
  const redraw = () => draw(cv);

  function update() {
    const d = decOf(), q = quant(v), e = errOf(v), step = stepOf(), b = compBits(v);
    rdVal.set(fx(v, d)); rdQ.set(fx(q, d)); rdErr.set(fs(e, d + 1));
    rdStep.set(String(+step.toPrecision(4)) + ' (max error is half of it)');
    rdBits.set(String(b) + (P.kind === 'scale' ? ' per component' : P.kind === 'byte' ? ' for this axis (1 flag bit, then 8)' : P.kind === 'fixed' ? ' per component, always' : ' per value'));
    rdWire.set(P.kind === 'scale' ? '7 + 3 x ' + b + ' = ' + (7 + 3 * b) + ' bits for an FVector (192 as three doubles)'
      : P.kind === 'fixed' ? '3 x 16 = 48 bits'
      : P.kind === 'byte' ? b + ' bit' + (b > 1 ? 's' : '') + ' of 64 as a double'
      : b + ' bits of 32 as a float');
    redraw();
  }

  const px2 = (ev) => ev.clientX - cv.el.getBoundingClientRect().left;
  const onMove = (ev) => {
    const x = px2(ev), pw = cv.w - 18 - L.x0;
    if (x < L.x0 || x > cv.w - 18) { onLeave(); return; }
    hoverX = x;
    const { lo, hi } = win();
    const xv = lo + (x - L.x0) / pw * (hi - lo);
    const d = decOf();
    tip.textContent = 'value ' + fx(xv, d + 1) + ', quantized ' + fx(quant(xv), d) + ', error ' + fs(errOf(xv), d + 1);
    tip.style.display = 'block';
    tip.style.left = Math.min(Math.max(0, x - tip.offsetWidth / 2), Math.max(0, cv.w - tip.offsetWidth)) + 'px';
    tip.style.top = (L.y0b - 40) + 'px';
    redraw();
  };
  const onLeave = () => { hoverX = null; tip.style.display = 'none'; redraw(); };
  cv.el.addEventListener('pointermove', onMove);
  cv.el.addEventListener('pointerdown', onMove);
  cv.el.addEventListener('pointerleave', onLeave);

  readCols();
  const off = onTheme(() => { readCols(); redraw(); });
  applyPreset();
  return { destroy() { off(); cv.destroy(); } };
}