import { h, row, button, readout, cssVar, rafLoop, onTheme } from './ui.js';

const N = 32, STRUCT = 48, HEALTH = 32, LINE = 64, STEP_SECONDS = 0.25, HOLD_SECONDS = 2.5;
const AOS_LINES = Math.ceil(((N - 1) * STRUCT + HEALTH + 4) / LINE); // 24
const SOA_LINES = Math.ceil(N * 4 / LINE); // 2
const aosLine = (i) => Math.floor((i * STRUCT + HEALTH) / LINE);
const soaLine = (i) => Math.floor(i * 4 / LINE);

const CSS = `
figure.demo[data-demo="aos-soa"] canvas { display: block; width: 100%; margin-top: .5rem; }
figure.demo[data-demo="aos-soa"] .as-legend { display: flex; flex-wrap: wrap; gap: .2rem 1rem; font-size: .8rem; color: var(--demo-text-2); margin-top: .4rem; }
figure.demo[data-demo="aos-soa"] .as-legend i { display: inline-block; width: .8rem; height: .8rem; border-radius: 2px; vertical-align: -1px; margin-right: .3rem; }
figure.demo[data-demo="aos-soa"] .as-reads { display: flex; flex-wrap: wrap; gap: .25rem 1.5rem; margin-top: .5rem; font: 13px var(--font-mono); }
figure.demo[data-demo="aos-soa"] .as-reads div { display: flex; flex-wrap: wrap; gap: 0 .9rem; }
`;

export function mount(stage, ctx) {
  const style = h('style', { text: CSS });
  const cv = h('canvas', { role: 'img', 'aria-label': 'Cache lines loaded by a loop that reads health across 32 enemies, for AoS and SoA layouts' });
  stage.append(style);
  let i = ctx.reducedMotion ? N : 0; // reads done so far
  let playing = false, hold = 0, acc = 0, wasPlaying = false;

  const controls = row(stage);
  const bStep = button(controls, 'Step', () => { stopPlay(); if (i >= N) i = 0; else i++; update(); });
  const bPlay = button(controls, 'Play', () => (playing ? stopPlay() : startPlay()));
  button(controls, 'Reset', () => { stopPlay(); i = 0; update(); });
  const rIdx = readout(controls, 'index i');

  stage.append(cv);
  const legend = h('div', { class: 'as-legend' },
    h('span', {}, h('i', { style: 'background:var(--demo-2)' }), 'health bytes (filled once read)'),
    h('span', {}, h('i', { style: 'background:rgba(140,140,140,.4)' }), 'other bytes'),
    h('span', {}, h('i', { style: 'border:2px solid var(--demo-1)' }), 'line loaded'),
    h('span', { text: 'Arrays start on a 64-byte line. Enemy is 48 bytes, health at offset 32.' }));
  const reads = h('div', { class: 'as-reads' });
  const aosR = h('div', {}), soaR = h('div', {});
  reads.append(aosR, soaR);
  stage.append(legend, reads);
  const aLines = readout(aosR, 'AoS lines'), aUse = readout(aosR, 'useful');
  const sLines = readout(soaR, 'SoA lines'), sUse = readout(soaR, 'useful');

  const ctx2 = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, cols = 12;
  const GAP = 6, CH = 30, TITLE = 24, SEC_GAP = 14;
  const rowsOf = (n) => Math.ceil(n / cols);

  function size() {
    W = Math.max(1, Math.floor(stage.clientWidth - 24));
    cols = W >= 560 ? 12 : 6;
    H = TITLE * 2 + SEC_GAP + (rowsOf(AOS_LINES) + rowsOf(SOA_LINES)) * (CH + GAP);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.floor(W * dpr); cv.height = Math.floor(H * dpr);
    cv.style.height = H + 'px';
    ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  const color = {};
  const readColors = () => {
    for (const k of ['--demo-1', '--demo-2', '--demo-text', '--demo-text-2', '--demo-grid']) color[k] = cssVar(stage, k);
  };

  function lineRect(L, y0) {
    const cw = (W - (cols - 1) * GAP) / cols;
    return { x: (L % cols) * (cw + GAP), y: y0 + Math.floor(L / cols) * (CH + GAP), w: cw };
  }

  function draw() {
    if (!W) return;
    const c = ctx2;
    c.clearRect(0, 0, W, H);
    c.font = '13px system-ui, sans-serif';
    c.textBaseline = 'middle';
    const cur = i - 1;
    // loaded flags, computed from the reads so far
    const aosLoaded = new Uint8Array(AOS_LINES), soaLoaded = new Uint8Array(SOA_LINES);
    for (let k = 0; k < i; k++) { aosLoaded[aosLine(k)] = 1; soaLoaded[soaLine(k)] = 1; }

    // AoS
    c.fillStyle = color['--demo-text']; c.textAlign = 'left';
    c.fillText('AoS: std::vector<Enemy>, 48 B per element', 0, TITLE / 2);
    const y1 = TITLE;
    for (let L = 0; L < AOS_LINES; L++) {
      const r = lineRect(L, y1), u = r.w / LINE, loaded = aosLoaded[L];
      box(r, loaded, cur >= 0 && aosLine(cur) === L);
      // struct shading and health slots that fall in this line
      c.save(); c.beginPath(); c.rect(r.x, r.y, r.w, CH); c.clip();
      const j0 = Math.floor((L * LINE) / STRUCT) - 1;
      for (let j = Math.max(0, j0); j < N && j * STRUCT < (L + 1) * LINE; j++) {
        const s0 = j * STRUCT - L * LINE;
        c.fillStyle = j % 2 ? 'rgba(140,140,140,.16)' : 'rgba(140,140,140,.30)';
        if (!loaded) c.globalAlpha = 0.5;
        c.fillRect(r.x + s0 * u, r.y + 3, STRUCT * u, CH - 6);
        c.globalAlpha = 1;
        slot(r.x + (s0 + HEALTH) * u, r.y + 3, 4 * u, CH - 6, j < i, j === cur);
      }
      c.restore();
    }
    // SoA
    const y2 = TITLE * 2 + SEC_GAP + rowsOf(AOS_LINES) * (CH + GAP);
    c.fillStyle = color['--demo-text']; c.textAlign = 'left';
    c.fillText('SoA: std::vector<float> healths, 16 values per line', 0, y2 - TITLE / 2);
    for (let L = 0; L < SOA_LINES; L++) {
      const r = lineRect(L, y2), u = r.w / 16, loaded = soaLoaded[L];
      box(r, loaded, cur >= 0 && soaLine(cur) === L);
      for (let k = 0; k < 16; k++) {
        const idx = L * 16 + k;
        slot(r.x + k * u + 1, r.y + 3, u - 2, CH - 6, idx < i, idx === cur);
      }
    }

    function box(r, loaded, current) {
      c.beginPath(); c.roundRect(r.x, r.y, r.w, CH, 3);
      if (loaded) { c.fillStyle = 'rgba(51,140,237,.16)'; c.fill(); }
      c.lineWidth = loaded ? 2 : 1;
      c.strokeStyle = loaded ? color['--demo-1'] : color['--demo-grid'];
      c.stroke();
      if (current) { c.lineWidth = 2; c.strokeStyle = color['--demo-text']; c.beginPath(); c.roundRect(r.x - 2, r.y - 2, r.w + 4, CH + 4, 4); c.stroke(); }
    }
    function slot(x, y, w, hh, done, current) {
      w = Math.max(w, 3);
      c.fillStyle = color['--demo-2'];
      if (done) c.fillRect(x, y, w, hh);
      else { c.lineWidth = 1; c.strokeStyle = color['--demo-2']; c.strokeRect(x + .5, y + .5, w - 1, hh - 1); }
      if (current) { c.lineWidth = 2; c.strokeStyle = color['--demo-text']; c.strokeRect(x - 1, y - 1, w + 2, hh + 2); }
    }
  }

  function stats() {
    let aL = 0, sL = 0;
    const seenA = new Uint8Array(AOS_LINES), seenS = new Uint8Array(SOA_LINES);
    for (let k = 0; k < i; k++) { const a = aosLine(k), s = soaLine(k); if (!seenA[a]) { seenA[a] = 1; aL++; } if (!seenS[s]) { seenS[s] = 1; sL++; } }
    const use = i * 4;
    const pct = (b, l) => (l ? Math.round(100 * b / (l * LINE)) : 0) + '%';
    aLines.set(aL + ' (' + aL * LINE + ' B)'); aUse.set(use + ' B, ' + pct(use, aL));
    sLines.set(sL + ' (' + sL * LINE + ' B)'); sUse.set(use + ' B, ' + pct(use, sL));
    rIdx.set(i + ' of ' + N);
  }

  function update() { stats(); draw(); bPlay.textContent = playing ? 'Pause' : 'Play'; }
  const loop = rafLoop((dt) => {
    if (i >= N) {
      hold += dt;
      if (hold >= HOLD_SECONDS) { hold = 0; i = 0; acc = 0; update(); }
      return;
    }
    acc += dt;
    while (acc >= STEP_SECONDS && i < N) { acc -= STEP_SECONDS; i++; update(); }
  });
  function startPlay() { if (i >= N) i = 0; playing = true; hold = 0; acc = 0; loop.start(); update(); }
  function stopPlay() { playing = false; loop.stop(); update(); }

  readColors();
  const off = onTheme(() => { readColors(); draw(); });
  const ro = new ResizeObserver(size);
  ro.observe(stage);
  size(); stats(); bPlay.textContent = 'Play';
  if (!ctx.reducedMotion) startPlay();
  return {
    pause() { wasPlaying = playing; if (playing) { loop.stop(); } },
    resume() { if (wasPlaying && playing) loop.start(); },
    destroy() { loop.stop(); ro.disconnect(); off(); style.remove(); },
  };
}
