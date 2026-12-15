import { h, row, button, rafLoop } from './ui.js';

const TICK = 1.0; // seconds between writes
const CASES = [
  { title: 'One line', sub: 'counterA at 0, counterB at 4', shared: true },
  { title: 'alignas(64)', sub: 'counterA at 0, counterB at 64', shared: false },
];

const CSS = `
figure.demo[data-demo="false-sharing"] .fs-cases { display: flex; flex-wrap: wrap; gap: .75rem; margin-top: .5rem; }
figure.demo[data-demo="false-sharing"] .fs-case { flex: 1 1 290px; min-width: 0; border: 1px solid var(--demo-border); border-radius: 6px; background: var(--demo-surface); padding: .6rem; }
figure.demo[data-demo="false-sharing"] .fs-title { font-weight: 600; font-size: .9rem; }
figure.demo[data-demo="false-sharing"] .fs-sub { font: 12px var(--font-mono); color: var(--demo-text-2); margin-bottom: .5rem; }
figure.demo[data-demo="false-sharing"] .fs-cores { display: grid; grid-template-columns: 1fr 28px 1fr; align-items: center; }
figure.demo[data-demo="false-sharing"] .fs-core { border: 1px solid var(--demo-border); border-radius: 4px; padding: .4rem; min-width: 0; background: var(--background); }
figure.demo[data-demo="false-sharing"] .fs-corehead { font-size: .8rem; color: var(--demo-text-2); margin-bottom: .25rem; }
figure.demo[data-demo="false-sharing"] .fs-linehead { display: flex; flex-wrap: wrap; gap: 2px 6px; align-items: center; font: 11px var(--font-mono); margin-bottom: 3px; }
figure.demo[data-demo="false-sharing"] .fs-chip { border: 1px solid var(--demo-text-2); border-radius: 3px; padding: 0 .3rem; font: 600 11px var(--font-mono); white-space: nowrap; }
figure.demo[data-demo="false-sharing"] .fs-chip.m { border-color: var(--demo-1); color: var(--demo-text); }
figure.demo[data-demo="false-sharing"] .fs-chip.i { border-style: dashed; color: var(--demo-text-2); }
figure.demo[data-demo="false-sharing"] .fs-bytes { display: grid; grid-template-columns: repeat(16, 1fr); gap: 1px; height: 18px; }
figure.demo[data-demo="false-sharing"] .fs-bytes i { background: rgba(140,140,140,.3); border-radius: 1px; }
figure.demo[data-demo="false-sharing"] .fs-bytes i.a { background: var(--demo-1); }
figure.demo[data-demo="false-sharing"] .fs-bytes i.b { background: var(--demo-2); }
figure.demo[data-demo="false-sharing"] .fs-bytes.inv { opacity: .35; }
figure.demo[data-demo="false-sharing"] .fs-val { font: 12px var(--font-mono); margin-top: .3rem; }
figure.demo[data-demo="false-sharing"] .fs-mid { position: relative; height: 24px; }
figure.demo[data-demo="false-sharing"] .fs-dot { position: absolute; top: 4px; left: 0; width: 16px; height: 16px; border-radius: 3px; background: var(--demo-text); opacity: 0; }
figure.demo[data-demo="false-sharing"] .fs-reads { display: flex; flex-wrap: wrap; gap: .2rem 1rem; margin-top: .5rem; font: 13px var(--font-mono); }
figure.demo[data-demo="false-sharing"] .fs-note { margin: .5rem 0 0; font-size: .8rem; color: var(--demo-text-2); }
`;

function makeCase(def, parent) {
  const st = { shared: def.shared, own: def.shared ? ['M', 'I'] : ['M', 'M'], transfers: 0, inc: [0, 0] };
  const cores = [0, 1].map((k) => {
    const words = Array.from({ length: 16 }, () => h('i'));
    if (def.shared) { words[0].className = 'a'; words[1].className = 'b'; } else words[0].className = k ? 'b' : 'a';
    const chip = h('span', { class: 'fs-chip' });
    const bytes = h('div', { class: 'fs-bytes' }, ...words);
    const val = h('div', { class: 'fs-val' });
    const addr = def.shared ? '0x1000' : (k ? '0x1040' : '0x1000');
    const el = h('div', { class: 'fs-core' },
      h('div', { class: 'fs-corehead', text: 'Core ' + k + ' L1' }),
      h('div', { class: 'fs-linehead' }, h('span', { text: 'line ' + addr }), chip), bytes, val);
    return { el, chip, bytes, val };
  });
  const dot = h('div', { class: 'fs-dot' });
  const mid = h('div', { class: 'fs-mid' }, dot);
  const trVal = h('span', { class: 'demo-readout-value' });
  const incVal = h('span', { class: 'demo-readout-value' });
  const reads = h('div', { class: 'fs-reads' }, h('span', {}, 'line transfers ', trVal), h('span', {}, 'writes per core ', incVal));
  parent.append(h('div', { class: 'fs-case' },
    h('div', { class: 'fs-title', text: def.title }), h('div', { class: 'fs-sub', text: def.sub }),
    h('div', { class: 'fs-cores' }, cores[0].el, mid, cores[1].el), reads));

  function render() {
    cores.forEach((c, k) => {
      const m = st.own[k] === 'M';
      c.chip.textContent = m ? 'Modified' : 'Invalid';
      c.chip.className = 'fs-chip ' + (m ? 'm' : 'i');
      c.bytes.className = 'fs-bytes' + (m ? '' : ' inv');
      c.val.textContent = 'counter' + (k ? 'B' : 'A') + ' = ' + st.inc[k];
    });
    trVal.textContent = st.transfers;
    incVal.textContent = Math.max(st.inc[0], st.inc[1]);
  }
  render();
  return {
    tick(k) {
      if (st.shared && st.own[k] !== 'M') {
        st.own[1 - k] = 'I'; st.own[k] = 'M'; st.transfers++;
        const to = k ? 'calc(100% - 16px)' : '0px', from = k ? '0px' : 'calc(100% - 16px)';
        dot.animate([{ left: from, opacity: 1 }, { left: to, opacity: 1 }, { left: to, opacity: 0 }], { duration: 600, offset: [0, .75, 1], fill: 'none' });
      }
      st.inc[k]++;
      render();
    },
    reset() { st.own = def.shared ? ['M', 'I'] : ['M', 'M']; st.transfers = 0; st.inc = [0, 0]; render(); },
  };
}

export function mount(stage, ctx) {
  const style = h('style', { text: CSS });
  stage.append(style);
  let turn = 0, acc = 0, playing = false, wasPlaying = false;
  const controls = row(stage);
  const bPlay = button(controls, 'Play', () => (playing ? stopPlay() : startPlay()));
  button(controls, 'Step', () => { stopPlay(); step(); });
  button(controls, 'Reset', () => { stopPlay(); turn = 0; acc = 0; cases.forEach((c) => c.reset()); });
  const wrap = h('div', { class: 'fs-cases' });
  stage.append(wrap);
  const cases = CASES.map((d) => makeCase(d, wrap));
  stage.append(h('p', { class: 'fs-note', text: 'Simplified two-core model. The cores write in turn, one increment per tick. A write needs the line in Modified, so the other core copy goes Invalid. In the first case the line has to move before every write.' }));

  function step() { cases.forEach((c) => c.tick(turn)); turn ^= 1; }
  const loop = rafLoop((dt) => { acc += dt; if (acc >= TICK) { acc -= TICK; step(); } });
  function startPlay() { playing = true; acc = TICK; loop.start(); bPlay.textContent = 'Pause'; }
  function stopPlay() { playing = false; loop.stop(); bPlay.textContent = 'Play'; }

  if (ctx.reducedMotion) { for (let k = 0; k < 8; k++) step(); } else startPlay();
  return {
    pause() { wasPlaying = playing; loop.stop(); },
    resume() { if (wasPlaying && playing) loop.start(); },
    destroy() { loop.stop(); style.remove(); },
  };
}
