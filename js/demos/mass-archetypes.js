// Mass archetypes and chunks: spawn fish, add or remove FFishPromotedTag, and see which archetypes a processor's query matches.
import { h, row, button, choice, readout } from './ui.js';

const CAP = 6; // slots per chunk in this figure. The real 8 KB fish chunk holds 120.
const MAX_ENTITIES = 36;
const FRAGS = ['FFishMotionFragment', 'FFishWanderFragment', 'FFishFlockFragment', 'FFishGridCellFragment', 'FFishInstanceFragment'];
const SHARED = 'FFishProfileFragment';
const TAG = 'FFishPromotedTag';

const QUERIES = {
  none: { label: 'none', all: [], none: [], text: 'Pick a processor to see which archetypes its query matches.' },
  grid: { label: 'UMassProcessor_FishGrid', all: ['FFishMotionFragment', 'FFishFlockFragment', 'FFishGridCellFragment'], none: [TAG] },
  simulate: { label: 'UMassProcessor_FishSimulate', all: ['FFishMotionFragment', 'FFishWanderFragment', 'FFishFlockFragment', SHARED], none: [TAG] },
  upload: { label: 'UMassProcessor_FishInstanceUpload', all: ['FFishMotionFragment', 'FFishInstanceFragment'], none: [] },
};
for (const q of Object.values(QUERIES)) {
  if (!q.text) q.text = 'Requires ' + q.all.join(', ') + '. ' + (q.none.length ? 'Excludes ' + q.none.join(', ') + '.' : 'No tag requirement.');
}

const css = `
figure.demo[data-demo="mass-archetypes"] .ma-req { margin: 0 0 .6rem; color: var(--demo-text-2); font-size: .85em; min-height: 2.6em; }
figure.demo[data-demo="mass-archetypes"] .ma-arch { border: 1px solid var(--demo-border); border-radius: 8px; padding: .55rem .65rem; margin: 0 0 .6rem; background: var(--background); transition: opacity .2s; }
figure.demo[data-demo="mass-archetypes"] .ma-arch.match { border: 2px solid var(--demo-3); padding: calc(.55rem - 1px) calc(.65rem - 1px); }
figure.demo[data-demo="mass-archetypes"] .ma-arch.miss { opacity: .5; }
figure.demo[data-demo="mass-archetypes"] .ma-head { display: flex; flex-wrap: wrap; gap: .3rem .8rem; align-items: baseline; margin-bottom: .35rem; }
figure.demo[data-demo="mass-archetypes"] .ma-name { font-weight: 600; }
figure.demo[data-demo="mass-archetypes"] .ma-badge { font-size: .8em; color: var(--demo-text-2); }
figure.demo[data-demo="mass-archetypes"] .ma-arch.match .ma-badge { color: var(--demo-3); }
figure.demo[data-demo="mass-archetypes"] .ma-comp { display: flex; flex-wrap: wrap; gap: .25rem; margin-bottom: .5rem; }
figure.demo[data-demo="mass-archetypes"] .ma-chip { font-family: var(--font-mono); font-size: .74em; padding: .05rem .4rem; border-radius: 4px; border: 1px solid var(--demo-border); color: var(--demo-text); }
figure.demo[data-demo="mass-archetypes"] .ma-chip.shared { border-style: dashed; }
figure.demo[data-demo="mass-archetypes"] .ma-chip.tag { border-color: var(--demo-text-2); background: color-mix(in srgb, var(--demo-text-2) 18%, transparent); }
figure.demo[data-demo="mass-archetypes"] .ma-chip.none { color: var(--demo-text-2); border-color: transparent; }
figure.demo[data-demo="mass-archetypes"] .ma-chunks { display: flex; flex-wrap: wrap; gap: .5rem; min-height: 3.6rem; align-items: flex-start; }
figure.demo[data-demo="mass-archetypes"] .ma-empty { color: var(--demo-text-2); font-size: .85em; align-self: center; }
figure.demo[data-demo="mass-archetypes"] .ma-chunk { border: 1px solid var(--demo-border); border-radius: 6px; padding: .25rem .35rem .35rem; }
figure.demo[data-demo="mass-archetypes"] .ma-chunk.freed { border-style: dashed; opacity: .7; }
figure.demo[data-demo="mass-archetypes"] .ma-chunk-h { font-family: var(--font-mono); font-size: .72em; color: var(--demo-text-2); margin-bottom: .2rem; }
figure.demo[data-demo="mass-archetypes"] .ma-slots { display: flex; gap: 3px; }
figure.demo[data-demo="mass-archetypes"] .ma-slot { width: 2.15rem; height: 1.75rem; padding: 0; border-radius: 4px; font: inherit; font-family: var(--font-mono); font-size: .72em; color: var(--demo-text); border: 1px dashed var(--demo-border); background: transparent; cursor: default; }
figure.demo[data-demo="mass-archetypes"] .ma-slot.a { border: 1px solid var(--demo-1); background: color-mix(in srgb, var(--demo-1) 30%, transparent); cursor: pointer; }
figure.demo[data-demo="mass-archetypes"] .ma-slot.b { border: 1px solid var(--demo-2); background: color-mix(in srgb, var(--demo-2) 30%, transparent); cursor: pointer; }
figure.demo[data-demo="mass-archetypes"] .ma-slot.sel { outline: 2px solid var(--demo-text); outline-offset: 1px; }
figure.demo[data-demo="mass-archetypes"] .ma-slot.moved { box-shadow: 0 0 0 2px var(--background), 0 0 0 3px var(--demo-text-2); }
figure.demo[data-demo="mass-archetypes"] .ma-slot:focus-visible { outline: 2px solid var(--demo-1); outline-offset: 2px; }
figure.demo[data-demo="mass-archetypes"] .ma-legend { display: flex; flex-wrap: wrap; gap: .3rem 1rem; font-size: .8em; color: var(--demo-text-2); margin: -.2rem 0 .5rem; }
figure.demo[data-demo="mass-archetypes"] .ma-key { display: inline-block; width: .8em; height: .8em; border-radius: 2px; margin-right: .35em; vertical-align: -.05em; box-sizing: border-box; }
figure.demo[data-demo="mass-archetypes"] .demo-choice { max-width: 100%; }
figure.demo[data-demo="mass-archetypes"] .demo-choice span { flex: none; }
figure.demo[data-demo="mass-archetypes"] .demo-choice select { min-width: 0; max-width: 100%; flex: 1 1 auto; }
@media (max-width: 480px) { figure.demo[data-demo="mass-archetypes"] .ma-chip { font-size: .66em; padding: .05rem .3rem; } }
figure.demo[data-demo="mass-archetypes"] .ma-log { margin: .1rem 0 0; font-size: .85em; min-height: 2.8em; }
`;

export function mount(stage) {
  stage.appendChild(h('style', { text: css }));

  const archetypes = [
    { name: 'Fish', tags: [], chunks: [] },
    { name: 'Fish + ' + TAG, tags: [TAG], chunks: [] },
  ];
  const entities = []; // id -> spawn area
  let selected = -1, query = 'simulate', moved = -1;

  function find(id) {
    for (let a = 0; a < archetypes.length; a++) {
      const chunks = archetypes[a].chunks;
      for (let c = 0; c < chunks.length; c++) {
        const s = chunks[c].ents.indexOf(id);
        if (s >= 0) return { a, c, s };
      }
    }
    return null;
  }

  // First chunk with room and the same shared value, else a freed chunk, else a new one (as FMassArchetypeData does).
  function add(a, id) {
    const area = entities[id], chunks = archetypes[a].chunks;
    let c = chunks.findIndex((k) => k.ents.length > 0 && k.ents.length < CAP && k.area === area);
    if (c < 0) c = chunks.findIndex((k) => k.ents.length === 0);
    if (c < 0) { chunks.push({ area, ents: [] }); c = chunks.length - 1; }
    chunks[c].area = area;
    chunks[c].ents.push(id);
    return { a, c, s: chunks[c].ents.length - 1 };
  }

  // Swap the chunk's last entity into the gap, then drop trailing empty chunks.
  function remove(loc) {
    const chunks = archetypes[loc.a].chunks, ents = chunks[loc.c].ents;
    const last = ents.pop();
    let swapped = -1;
    if (loc.s < ents.length) { ents[loc.s] = last; swapped = last; }
    while (chunks.length && chunks[chunks.length - 1].ents.length === 0) chunks.pop();
    return swapped;
  }

  const where = (l) => archetypes[l.a].name + ', chunk ' + l.c + ', slot ' + l.s;

  function spawn(area) {
    const id = entities.length;
    entities.push(area);
    return add(0, id);
  }

  function setTag(on) {
    const from = find(selected);
    if (!from || (from.a === 1) === on) return;
    const swapped = remove(from);
    const to = add(on ? 1 : 0, selected);
    moved = swapped;
    log.textContent = 'E' + selected + ' moved from ' + where(from) + ' to ' + where(to) + '. ' +
      (on ? 'Adding ' : 'Removing ') + TAG + ' is a structural change: Mass copies the fragment data into a chunk of the other archetype. ' +
      (swapped >= 0 ? 'E' + swapped + ', the last entity of the old chunk, moved into the gap.' : 'It was the last entity of its chunk, so nothing else moved.');
    render();
  }

  const controls = row(stage);
  const areaSel = choice(controls, 'Spawn area', [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], 'a');
  const spawnBtn = button(controls, 'Spawn entity', () => {
    const loc = spawn(areaSel.value);
    selected = entities.length - 1; moved = -1;
    log.textContent = 'E' + selected + ' created in ' + where(loc) + '. A new entity goes to the first chunk with room that has the same ' + SHARED + ' value.';
    render();
  });
  const promoteBtn = button(controls, 'Add ' + TAG, () => setTag(true));
  const demoteBtn = button(controls, 'Remove ' + TAG, () => setTag(false));

  const qrow = row(stage);
  const qSel = choice(qrow, 'Query of', Object.entries(QUERIES).map(([value, q]) => ({ value, label: q.label })), query, (v) => { query = v; render(); });
  const req = stage.appendChild(h('p', { class: 'ma-req' }));

  const reads = row(stage);
  const rFish = readout(reads, 'Fish:');
  const rProm = readout(reads, 'promoted:');
  const rChunks = readout(reads, 'chunks used:');
  const rIter = readout(reads, 'chunks the query visits:');

  stage.appendChild(h('div', { class: 'ma-legend' },
    h('span', {}, h('span', { class: 'ma-key', style: 'background: var(--demo-1)' }), 'spawn area A'),
    h('span', {}, h('span', { class: 'ma-key', style: 'background: var(--demo-2)' }), 'spawn area B'),
    h('span', {}, h('span', { class: 'ma-key', style: 'border: 2px solid var(--demo-3)' }), 'matched by the query'),
    h('span', {}, CAP + ' slots per chunk here, 120 in the real 8 KB chunk')));

  const boxes = archetypes.map((arch) => {
    const el = stage.appendChild(h('div', { class: 'ma-arch' }));
    const badge = h('span', { class: 'ma-badge' });
    el.append(h('div', { class: 'ma-head' }, h('span', { class: 'ma-name', text: arch.name }), badge));
    const comp = el.appendChild(h('div', { class: 'ma-comp' }));
    for (const f of FRAGS) comp.append(h('span', { class: 'ma-chip', text: f }));
    comp.append(h('span', { class: 'ma-chip shared', text: 'shared: ' + SHARED }));
    comp.append(arch.tags.length ? h('span', { class: 'ma-chip tag', text: 'tag: ' + TAG }) : h('span', { class: 'ma-chip none', text: 'no tags' }));
    const chunksEl = el.appendChild(h('div', { class: 'ma-chunks' }));
    return { el, badge, chunksEl };
  });
  const log = stage.appendChild(h('p', { class: 'ma-log' }));

  function matches(arch, q) {
    const has = (t) => FRAGS.includes(t) || t === SHARED || arch.tags.includes(t);
    return q.all.every(has) && !q.none.some((t) => arch.tags.includes(t));
  }

  function render() {
    const q = QUERIES[query];
    req.textContent = q.text;
    let used = 0, visited = 0;
    archetypes.forEach((arch, a) => {
      const box = boxes[a];
      const live = arch.chunks.filter((k) => k.ents.length).length;
      used += live;
      const on = query !== 'none' && matches(arch, q);
      if (on) visited += live;
      box.el.classList.toggle('match', on);
      box.el.classList.toggle('miss', query !== 'none' && !on);
      box.badge.textContent = query === 'none' ? '' : on ? 'matched, ' + live + (live === 1 ? ' chunk' : ' chunks') + ' visited' : 'skipped by this query';
      box.chunksEl.replaceChildren();
      if (!arch.chunks.length) box.chunksEl.append(h('span', { class: 'ma-empty', text: 'No entities, so no chunks.' }));
      arch.chunks.forEach((k, c) => {
        const slots = h('div', { class: 'ma-slots' });
        for (let s = 0; s < CAP; s++) {
          const id = k.ents[s];
          if (id === undefined) { slots.append(h('button', { type: 'button', class: 'ma-slot', disabled: '', 'aria-label': 'empty slot' })); continue; }
          const cls = 'ma-slot ' + entities[id] + (id === selected ? ' sel' : '') + (id === moved ? ' moved' : '');
          slots.append(h('button', {
            type: 'button', class: cls, text: 'E' + id, title: 'E' + id + ', spawn area ' + entities[id].toUpperCase() + ', chunk ' + c + ', slot ' + s,
            'aria-pressed': String(id === selected),
            onclick: () => { selected = id; render(); },
          }));
        }
        const head = k.ents.length ? 'chunk ' + c + ', area ' + k.area.toUpperCase() : 'chunk ' + c + ', empty, memory freed';
        box.chunksEl.append(h('div', { class: 'ma-chunk' + (k.ents.length ? '' : ' freed') }, h('div', { class: 'ma-chunk-h', text: head }), slots));
      });
    });
    const sel = find(selected);
    rFish.set(String(archetypes[0].chunks.reduce((n, k) => n + k.ents.length, 0)));
    rProm.set(String(archetypes[1].chunks.reduce((n, k) => n + k.ents.length, 0)));
    rChunks.set(String(used));
    rIter.set(query === 'none' ? '-' : String(visited));
    promoteBtn.disabled = !sel || sel.a !== 0;
    demoteBtn.disabled = !sel || sel.a !== 1;
    spawnBtn.disabled = entities.length >= MAX_ENTITIES;
  }

  // Default state: two spawn areas whose fish share no chunk, and one promoted fish.
  for (let i = 0; i < 6; i++) spawn('a');
  for (let i = 0; i < 4; i++) spawn('b');
  for (let i = 0; i < 3; i++) spawn('a');
  selected = 2;
  setTag(true);
  return {};
}