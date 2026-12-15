import { h, row, button, choice, readout } from './ui.js';

const PRESETS = {
  enemy: {
    label: 'Enemy (page example)',
    members: [
      { n: 'isDead', t: 'bool', size: 1, al: 1 },
      { n: 'position', t: 'Vector3', size: 12, al: 4 },
      { n: 'velocity', t: 'Vector3', size: 12, al: 4 },
      { n: 'aiState', t: 'int', size: 4, al: 4 },
      { n: 'health', t: 'float', size: 4, al: 4 },
      { n: 'sprite', t: 'Texture*', size: 8, al: 8 },
    ],
  },
  bad: {
    label: 'BadStruct (page example)',
    members: [
      { n: 'a', t: 'char', size: 1, al: 1 },
      { n: 'b', t: 'int', size: 4, al: 4 },
      { n: 'c', t: 'char', size: 1, al: 1 },
    ],
  },
};

const CSS = `
figure.demo[data-demo="padding"] .pd-body { display: flex; flex-wrap: wrap; gap: 1rem 1.25rem; align-items: flex-start; margin-top: .5rem; }
figure.demo[data-demo="padding"] .pd-gridwrap { flex: 1 1 280px; min-width: 0; max-width: 460px; }
figure.demo[data-demo="padding"] ul.pd-list { flex: 1 1 230px; min-width: 0; list-style: none; margin: 0; padding: 0; }
figure.demo[data-demo="padding"] ul.pd-list li { margin: 0 0 3px; }
figure.demo[data-demo="padding"] .pd-row { display: grid; grid-template-columns: 2rem 1fr; align-items: stretch; margin-bottom: 3px; }
figure.demo[data-demo="padding"] .pd-off { font: 12px var(--font-mono); color: var(--demo-text-2); align-self: center; }
figure.demo[data-demo="padding"] .pd-cells { display: grid; grid-template-columns: repeat(8, 1fr); gap: 2px; height: 34px; }
figure.demo[data-demo="padding"] .pd-head { grid-template-columns: 2rem 1fr; display: grid; font: 11px var(--font-mono); color: var(--demo-text-2); margin-bottom: 2px; }
figure.demo[data-demo="padding"] .pd-head span { display: grid; grid-template-columns: repeat(8, 1fr); text-align: center; }
figure.demo[data-demo="padding"] .pd-seg { border-radius: 3px; font: 600 11px var(--font-mono); color: #111; display: flex; align-items: center; justify-content: center; overflow: hidden; white-space: nowrap; min-width: 0; }
figure.demo[data-demo="padding"] .pd-pad { color: var(--demo-text-2); font-weight: 400; border: 1px solid var(--demo-border); background: repeating-linear-gradient(135deg, transparent 0 4px, rgba(140,140,140,.35) 4px 5px); }
figure.demo[data-demo="padding"] .pd-item { display: flex; align-items: center; gap: .4rem; padding: .25rem .4rem; margin-bottom: 3px; border: 1px solid var(--demo-border); border-radius: 4px; background: var(--demo-surface); position: relative; font-size: .85rem; }
figure.demo[data-demo="padding"] .pd-item.drag { z-index: 2; box-shadow: 0 2px 8px rgba(0,0,0,.5); }
figure.demo[data-demo="padding"] .pd-handle { cursor: grab; touch-action: none; user-select: none; padding: 0 .35rem; font-size: 1.1rem; line-height: 1.6; color: var(--demo-text-2); }
figure.demo[data-demo="padding"] .pd-sw { width: .8rem; height: .8rem; border-radius: 2px; flex: none; }
figure.demo[data-demo="padding"] .pd-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
figure.demo[data-demo="padding"] .pd-name small { color: var(--demo-text-2); font: 11px var(--font-mono); margin-left: .35rem; }
figure.demo[data-demo="padding"] .pd-item button { padding: 0 .45rem; min-width: 2rem; min-height: 1.8rem; }
figure.demo[data-demo="padding"] .pd-reads { display: flex; flex-wrap: wrap; gap: .25rem 1rem; margin-top: .6rem; font: 13px var(--font-mono); }
figure.demo[data-demo="padding"] .pd-note { margin: .5rem 0 0; font-size: .85rem; color: var(--demo-text-2); }
`;

export function mount(stage, ctx) {
  const style = h('style', { text: CSS });
  stage.append(style);
  let presetKey = 'enemy';
  let items = [];
  const load = () => { items = PRESETS[presetKey].members.map((m, i) => ({ ...m, c: i + 1 })); };
  load();

  const controls = row(stage);
  choice(controls, 'Struct', Object.entries(PRESETS).map(([v, p]) => ({ value: v, label: p.label })), presetKey, (v) => { presetKey = v; load(); render(); });
  button(controls, 'Sort by alignment', () => { items = items.map((m, i) => ({ m, i })).sort((a, b) => b.m.al - a.m.al || a.i - b.i).map((x) => x.m); render(); });
  button(controls, 'Reset order', () => { load(); render(); });

  const reads = h('div', { class: 'pd-reads' });
  const rSize = readout(reads, 'sizeof'), rAlign = readout(reads, 'alignof'), rPad = readout(reads, 'padding'), rHoles = readout(reads, 'holes'), rMem = readout(reads, 'members');
  const gridwrap = h('div', { class: 'pd-gridwrap' });
  const list = h('ul', { class: 'pd-list', 'aria-label': 'Members in declaration order' });
  const note = h('p', { class: 'pd-note' });
  stage.append(h('div', { class: 'pd-body' }, gridwrap, list), reads, note);
  stage.append(h('p', { class: 'pd-note', text: 'Sizes are for x64: pointer 8, int 4, float 4, bool 1, Vector3 is 3 floats (12 bytes, align 4), as on the page. Hatched bytes are padding.' }));

  function layout() {
    const segs = [];
    let off = 0, maxAl = 1, members = 0;
    for (const m of items) {
      const pad = (m.al - (off % m.al)) % m.al;
      if (pad) segs.push({ pad: true, start: off, len: pad });
      off += pad;
      segs.push({ m, start: off, len: m.size });
      off += m.size; members += m.size;
      if (m.al > maxAl) maxAl = m.al;
    }
    const total = Math.ceil(off / maxAl) * maxAl;
    if (total > off) segs.push({ pad: true, start: off, len: total - off, tail: true });
    return { segs, total, maxAl, members };
  }

  function render() {
    const { segs, total, maxAl, members } = layout();
    // grid
    const rows = Math.ceil(total / 8);
    const pieces = [];
    for (const sg of segs) {
      for (let b = sg.start; b < sg.start + sg.len;) {
        const r = Math.floor(b / 8), end = Math.min(sg.start + sg.len, (r + 1) * 8);
        pieces.push({ sg, r, c: b % 8, len: end - b });
        b = end;
      }
    }
    const widest = new Map();
    for (const p of pieces) { const w = widest.get(p.sg); if (!w || p.len > w.len) widest.set(p.sg, p); }
    gridwrap.replaceChildren(h('div', { class: 'pd-head' }, h('span'), h('span', {}, ...[0,1,2,3,4,5,6,7].map((i) => h('i', { text: '+' + i, style: 'font-style:normal' })))));
    for (let r = 0; r < rows; r++) {
      const cells = h('div', { class: 'pd-cells' });
      for (const p of pieces) if (p.r === r) {
        const sg = p.sg, label = widest.get(sg) === p;
        const el = h('div', { class: 'pd-seg' + (sg.pad ? ' pd-pad' : ''), style: 'grid-column:' + (p.c + 1) + ' / span ' + p.len + (sg.pad ? '' : ';background:var(--demo-' + sg.m.c + ')'), title: sg.pad ? 'padding, ' + sg.len + ' bytes at offset ' + sg.start : sg.m.t + ' ' + sg.m.n + ', ' + sg.m.size + ' bytes at offset ' + sg.start });
        if (label) el.textContent = sg.pad ? (p.len > 1 ? 'pad ' + sg.len : '') : (p.len >= 2 || sg.m.n.length <= 2 ? sg.m.n : '');
        cells.append(el);
      }
      gridwrap.append(h('div', { class: 'pd-row' }, h('span', { class: 'pd-off', text: String(r * 8) }), cells));
    }
    // readouts
    const pads = segs.filter((s) => s.pad);
    const padBytes = pads.reduce((a, s) => a + s.len, 0);
    rSize.set(total + ' B'); rAlign.set(String(maxAl)); rPad.set(padBytes + ' B'); rHoles.set(String(pads.length)); rMem.set(members + ' B');
    note.textContent = padBytes === 0 ? 'No padding.' :
      total === Math.ceil(members / maxAl) * maxAl && pads.length <= 1 && pads[0]?.tail
        ? 'Only tail padding is left. ' + members + ' bytes of members round up to a multiple of alignof (' + maxAl + '), so ' + total + ' is the smallest sizeof for these members.'
        : 'Smallest possible sizeof for these members: ' + Math.ceil(members / maxAl) * maxAl + ' B.';
    // list
    list.replaceChildren(...items.map((m, i) => {
      const li = h('li', { class: 'pd-item' },
        h('span', { class: 'pd-handle', title: 'Drag to reorder', 'aria-hidden': 'true', text: '≡' }),
        h('span', { class: 'pd-sw', style: 'background:var(--demo-' + m.c + ')' }),
        h('span', { class: 'pd-name' }, m.n, h('small', { text: m.t + ' ' + m.size + '/' + m.al })),
        h('button', { type: 'button', class: 'demo-button', 'aria-label': 'Move ' + m.n + ' up', text: '▲', onclick: () => move(i, i - 1) }),
        h('button', { type: 'button', class: 'demo-button', 'aria-label': 'Move ' + m.n + ' down', text: '▼', onclick: () => move(i, i + 1) }));
      li.querySelectorAll('button')[0].disabled = i === 0;
      li.querySelectorAll('button')[1].disabled = i === items.length - 1;
      drag(li, li.firstChild, i);
      return li;
    }));
  }

  function move(from, to) {
    if (to < 0 || to >= items.length || from === to) return;
    const [m] = items.splice(from, 1);
    items.splice(to, 0, m);
    render();
  }

  function drag(li, handle, i) {
    let y0 = 0, target = i, step = 0, active = false;
    handle.addEventListener('pointerdown', (e) => {
      active = true; y0 = e.clientY; target = i;
      const lis = [...list.children];
      step = lis.length > 1 ? lis[1].offsetTop - lis[0].offsetTop : li.offsetHeight;
      handle.setPointerCapture(e.pointerId);
      li.classList.add('drag');
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!active) return;
      const dy = e.clientY - y0;
      li.style.transform = 'translateY(' + dy + 'px)';
      target = Math.max(0, Math.min(items.length - 1, Math.round(i + dy / step)));
      [...list.children].forEach((o, j) => {
        if (j === i) return;
        o.style.transform = i < j && j <= target ? 'translateY(' + -step + 'px)' : target <= j && j < i ? 'translateY(' + step + 'px)' : '';
      });
    });
    const end = () => {
      if (!active) return;
      active = false;
      [...list.children].forEach((o) => { o.style.transform = ''; });
      li.classList.remove('drag');
      move(i, target);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  render();
  return { destroy() { style.remove(); } };
}
