// Small helpers shared by the demos. No dependencies.
export const SVG_NS = 'http://www.w3.org/2000/svg';

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  el.append(...kids);
  return el;
}

export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids);
  return el;
}

// A row of controls. Call once per row.
export function row(parent) {
  return parent.appendChild(h('div', { class: 'demo-controls' }));
}

export function slider(parent, { label, min, max, step = 1, value, fmt = (v) => String(v) }, onInput) {
  const out = h('output', { class: 'demo-value' });
  const input = h('input', { type: 'range', min, max, step, value });
  const wrap = h('label', { class: 'demo-slider' }, h('span', { text: label }), input, out);
  const sync = () => { out.textContent = fmt(Number(input.value)); };
  input.addEventListener('input', () => { sync(); onInput?.(Number(input.value)); });
  sync();
  parent.appendChild(wrap);
  return { input, get: () => Number(input.value), set(v) { input.value = v; sync(); } };
}

export function button(parent, label, onClick) {
  return parent.appendChild(h('button', { type: 'button', class: 'demo-button', text: label, onclick: onClick }));
}

export function check(parent, label, checked, onChange) {
  const input = h('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange?.(input.checked));
  parent.appendChild(h('label', { class: 'demo-check' }, input, h('span', { text: label })));
  return input;
}

export function choice(parent, label, options, value, onChange) {
  const sel = h('select', {}, ...options.map((o) => h('option', { value: o.value, text: o.label })));
  sel.value = value;
  sel.addEventListener('change', () => onChange?.(sel.value));
  parent.appendChild(h('label', { class: 'demo-choice' }, h('span', { text: label }), sel));
  return sel;
}

export function readout(parent, label = '') {
  const val = h('span', { class: 'demo-readout-value' });
  parent.appendChild(h('span', { class: 'demo-readout' }, label ? h('span', { text: label + ' ' }) : '', val));
  return { set(text) { val.textContent = text; } };
}

// HiDPI canvas that tracks its container width. draw() is called after every resize.
export function canvas(parent, { height = 320, draw } = {}) {
  const el = parent.appendChild(h('canvas', { class: 'demo-canvas' }));
  const ctx = el.getContext('2d');
  const state = { el, ctx, w: 0, h: height, dpr: 1 };
  const resize = () => {
    const w = Math.max(1, Math.floor(el.parentElement.clientWidth));
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.w = w;
    el.width = Math.floor(w * state.dpr);
    el.height = Math.floor(height * state.dpr);
    el.style.height = height + 'px';
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    draw?.(state);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(el.parentElement);
  resize();
  state.destroy = () => ro.disconnect();
  return state;
}

// Resolved value of a CSS custom property, for canvas drawing. Re-read after onTheme fires.
export function cssVar(el, name) {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

// Calls fn when the site switches between light and dark.
export function onTheme(fn) {
  const mo = new MutationObserver(fn);
  mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  return () => mo.disconnect();
}

// requestAnimationFrame loop with dt in seconds, clamped so a background tab does not jump.
export function rafLoop(step) {
  let id = 0, last = 0;
  const tick = (t) => {
    const dt = last ? Math.min((t - last) / 1000, 0.1) : 0;
    last = t;
    step(dt);
    id = requestAnimationFrame(tick);
  };
  return {
    start() { if (!id) { last = 0; id = requestAnimationFrame(tick); } },
    stop() { cancelAnimationFrame(id); id = 0; },
    get running() { return id !== 0; },
  };
}

export const series = (n) => 'var(--demo-' + n + ')';
