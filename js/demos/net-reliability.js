import { h, row, button, choice, readout, canvas, cssVar, onTheme, rafLoop } from './ui.js';

const FLIGHT = 0.8;      // seconds one way
const INTERVAL = 0.25;    // seconds between packets, each direction
const WIN = 32;          // ack bits cover the 32 sequences before Ack
const RING = 256;
const AUTO_DROP_INDEX = 5;

// The page's IsSeqNewer, correct across the 65535 -> 0 wrap.
const isNewer = (a, b) => ((a > b) && (a - b <= 32768)) || ((a < b) && (b - a > 32768));
const u16 = (n) => n & 0xFFFF;

function makeSim(start, autoDrop) {
  return {
    start, autoDrop, t: 0, sendT: 0, ackT: 0, nextSeq: start, idx: 0, nextMsg: 1,
    sSeq: new Int32Array(RING).fill(-1), sState: new Uint8Array(RING), sMsg: new Int16Array(RING).fill(-1),
    done: new Set(), queue: [], rRing: new Int32Array(RING).fill(-1),
    latest: -1, senderAck: -1, lastSent: -1, lost: 0, resent: 0, dropFwd: 0, dropAck: 0,
    packets: [], check: '', wrap: '', event: '',
  };
}

function buildAckBits(sim) {
  let bits = 0;
  for (let n = 0; n < WIN; n++) {
    const seq = u16(sim.latest - 1 - n);
    if (sim.rRing[seq % RING] === seq) bits |= (1 << n);
  }
  return bits >>> 0;
}

function markAcked(sim, seq) {
  const i = seq % RING;
  if (sim.sSeq[i] === seq && sim.sState[i] === 0) {
    sim.sState[i] = 1;
    if (sim.sMsg[i] >= 0) sim.done.add(sim.sMsg[i]);
  }
}

function onAck(sim, ack, bits) {
  if (sim.senderAck < 0 || isNewer(ack, sim.senderAck)) sim.senderAck = ack;
  markAcked(sim, ack);
  for (let n = 0; n < WIN; n++) if (bits & (1 << n)) markAcked(sim, u16(ack - 1 - n));
  // A packet that fell out of the window without an ack is lost.
  for (let i = 0; i < RING; i++) {
    if (sim.sSeq[i] < 0 || sim.sState[i] !== 0) continue;
    const d = u16(sim.senderAck - sim.sSeq[i]);
    if (d <= WIN || d >= 32768) continue;
    sim.sState[i] = 2;
    sim.lost++;
    const m = sim.sMsg[i];
    sim.event = 'seq ' + sim.sSeq[i] + ' lost, ' + (m < 0 ? 'it carried only state, nothing to resend' : 'it carried M' + m + ', resend queued');
    if (m < 0 || sim.done.has(m) || sim.queue.includes(m)) continue;
    let carried = false;
    for (let j = 0; j < RING; j++) if (sim.sState[j] === 0 && sim.sMsg[j] === m) carried = true;
    if (!carried) sim.queue.push(m);
  }
}

function receive(sim, seq) {
  if (sim.latest < 0) {
    sim.latest = seq;
    sim.check = 'first packet, seq ' + seq;
  } else {
    const n = isNewer(seq, sim.latest);
    sim.check = 'IsSeqNewer(' + seq + ', ' + sim.latest + ') = ' + n + ', plain ' + seq + ' > ' + sim.latest + ' = ' + (seq > sim.latest);
    if (n !== (seq > sim.latest)) sim.wrap = sim.check;
    if (n) sim.latest = seq;
  }
  sim.rRing[seq % RING] = seq;
}

function sendData(sim) {
  const idx = sim.idx++;
  const seq = sim.nextSeq;
  sim.nextSeq = u16(seq + 1);
  let msg = -1, again = false;
  if (sim.queue.length) { msg = sim.queue.shift(); again = true; sim.resent++; sim.event = 'M' + msg + ' resent in seq ' + seq; }
  else if (idx % 4 === 1) msg = sim.nextMsg++;
  const i = seq % RING;
  sim.sSeq[i] = seq; sim.sState[i] = 0; sim.sMsg[i] = msg;
  sim.lastSent = seq;
  let dropAt = Infinity;
  if (sim.autoDrop && idx === AUTO_DROP_INDEX) { dropAt = FLIGHT * 0.5; sim.autoDrop = false; }
  else if (sim.dropFwd > 0) { sim.dropFwd--; dropAt = FLIGHT * 0.5; }
  sim.packets.push({ dir: 0, seq, msg, again, age: 0, dropAt, dead: false, deadT: 0, ack: 0, bits: 0 });
}

function sendAck(sim) {
  if (sim.latest < 0) return;
  let dropAt = Infinity;
  if (sim.dropAck > 0) { sim.dropAck--; dropAt = FLIGHT * 0.5; }
  sim.packets.push({ dir: 1, seq: 0, msg: -1, again: false, age: 0, dropAt, dead: false, deadT: 0, ack: sim.latest, bits: buildAckBits(sim) });
}

function step(sim, dt) {
  sim.t += dt;
  sim.sendT += dt;
  while (sim.sendT >= INTERVAL) { sim.sendT -= INTERVAL; sendData(sim); }
  sim.ackT += dt;
  while (sim.ackT >= INTERVAL) { sim.ackT -= INTERVAL; sendAck(sim); }
  const ps = sim.packets;
  let w = 0;
  for (let r = 0; r < ps.length; r++) {
    const p = ps[r];
    p.age += dt;
    if (p.dead) { p.deadT += dt; if (p.deadT > 0.7) continue; }
    else if (p.age >= p.dropAt) p.dead = true;
    else if (p.age >= FLIGHT) {
      if (p.dir === 0) receive(sim, p.seq); else onAck(sim, p.ack, p.bits);
      continue;
    }
    ps[w++] = p;
  }
  ps.length = w;
}

const CSS = 'figure.demo[data-demo="net-reliability"] .nr-wrap{position:relative}' +
  'figure.demo[data-demo="net-reliability"] canvas{touch-action:pan-y;cursor:default}' +
  'figure.demo[data-demo="net-reliability"] .nr-stats{display:flex;flex-wrap:wrap;gap:.2rem 1.2rem;margin:.55rem 0 0}' +
  'figure.demo[data-demo="net-reliability"] .nr-hint{margin:.1rem 0 .5rem;color:var(--demo-text-2);font-size:.9em}';

export function mount(stage, ctx) {
  stage.appendChild(h('style', { text: CSS }));
  const startsPlaying = !ctx.reducedMotion;
  let sim, playing = startsPlaying, visible = true, speed = 2, hover = null;

  const reset = (start) => {
    sim = makeSim(start, true);
    if (ctx.reducedMotion) { playing = false; for (let i = 0; i < 560; i++) step(sim, 0.02); }
    syncPlay(); update();
  };

  const r1 = row(stage);
  const playBtn = button(r1, 'Pause', () => { playing = !playing; syncPlay(); if (playing) loop.start(); else { loop.stop(); update(); } });
  button(r1, 'Drop next packet', () => { sim.dropFwd++; });
  button(r1, 'Drop next ack', () => { sim.dropAck++; });
  button(r1, 'Start near wrap', () => reset(65530));
  button(r1, 'Reset', () => reset(0));
  choice(r1, 'Speed', [{ value: '1', label: '1x' }, { value: '2', label: '2x' }, { value: '4', label: '4x' }], '2', (v) => { speed = Number(v); });
  stage.appendChild(h('p', { class: 'nr-hint', text: 'Click a packet in flight to drop it. The sender calls a packet lost when it falls out of the 32-packet ack window unacked.' }));

  const wrap = stage.appendChild(h('div', { class: 'nr-wrap' }));
  const tip = wrap.appendChild(h('div', { class: 'demo-tooltip', style: 'display:none' }));
  const stats = stage.appendChild(h('div', { class: 'nr-stats' }));
  const rdLatest = readout(stats, 'Latest ack');
  const rdLost = readout(stats, 'Packets lost');
  const rdResent = readout(stats, 'Messages resent');
  const rdBits = readout(stage.appendChild(h('div', { class: 'nr-stats' })), 'AckBits');
  const rdCheck = readout(stage.appendChild(h('div', { class: 'nr-stats' })), 'Newest check');
  const rdWrap = readout(stage.appendChild(h('div', { class: 'nr-stats' })), 'Wrap check');
  const rdEvent = readout(stage.appendChild(h('div', { class: 'nr-stats' })), 'Last event');

  const H = 352;
  let col, mono;
  const readCols = () => {
    col = {
      text: cssVar(stage, '--demo-text'), text2: cssVar(stage, '--demo-text-2'), grid: cssVar(stage, '--demo-grid'),
      pkt: cssVar(stage, '--demo-1'), msg: cssVar(stage, '--demo-2'), ack: cssVar(stage, '--demo-3'),
      good: cssVar(stage, '--demo-good'), bad: cssVar(stage, '--demo-critical'), surface: cssVar(stage, '--demo-surface'),
    };
    mono = cssVar(stage, '--font-mono') || 'ui-monospace, Consolas, monospace';
  };

  const geom = (w) => {
    const xs = 26, xr = w - 26;
    const cx0 = 8, cw = (w - 16) / (WIN + 1);
    return { xs, xr, yF: 58, yB: 116, cx0, cw, yR: 212, yS: 286 };
  };
  const pktX = (g, p) => (p.dir === 0 ? g.xs + (g.xr - g.xs) * (p.age / FLIGHT) : g.xr - (g.xr - g.xs) * (p.age / FLIGHT));
  const cellColor = (state) => (state === 1 ? col.good : state === 2 ? col.bad : null);

  const draw = ({ ctx: c, w }) => {
    if (!sim) return;
    if (!col) readCols();
    const g = geom(w);
    c.clearRect(0, 0, w, H);
    c.textBaseline = 'middle';
    c.font = '12px ' + mono;
    c.fillStyle = col.text2;
    c.textAlign = 'left'; c.fillText('Sender', 4, 14);
    c.textAlign = 'right'; c.fillText('Receiver', w - 4, 14);
    // lanes
    c.strokeStyle = col.grid; c.lineWidth = 1; c.setLineDash([4, 4]);
    for (const y of [g.yF, g.yB]) { c.beginPath(); c.moveTo(g.xs, y); c.lineTo(g.xr, y); c.stroke(); }
    c.setLineDash([]);
    c.font = '11px ' + mono; c.fillStyle = col.text2; c.textAlign = 'left';
    c.fillText('data packets', g.xs, g.yF + 26);
    c.fillText('ack packets', g.xs, g.yB + 26);
    // packets
    for (const p of sim.packets) {
      const x = pktX(g, p), y = p.dir === 0 ? g.yF : g.yB;
      const a = p.dead ? Math.max(0, 1 - p.deadT / 0.7) : 1;
      const base = p.dir === 0 ? col.pkt : col.ack;
      c.globalAlpha = a;
      c.lineWidth = 2;
      c.fillStyle = col.surface;
      c.strokeStyle = p.dead ? col.bad : base;
      c.beginPath(); c.roundRect(x - 19, y - 11, 38, 22, 5); c.fill(); c.stroke();
      c.fillStyle = col.text; c.font = '11px ' + mono; c.textAlign = 'center';
      c.fillText(String(p.dir === 0 ? p.seq : p.ack), x, y + 1);
      if (p.dir === 0 && p.msg >= 0) {
        c.fillStyle = col.msg; c.font = '11px ' + mono;
        c.fillText('M' + p.msg + (p.again ? ' again' : ''), x, y - 20);
      }
      if (p.dead) { c.fillStyle = col.bad; c.fillText('dropped', x, y + (p.dir === 0 ? -20 : 21)); }
      if (hover && hover.p === p && !p.dead) { c.strokeStyle = col.text; c.lineWidth = 1; c.beginPath(); c.roundRect(x - 22, y - 14, 44, 28, 7); c.stroke(); }
      c.globalAlpha = 1;
    }
    // receiver strip
    c.textAlign = 'left'; c.font = '12px ' + mono; c.fillStyle = col.text2;
    c.fillText('Receiver: Ack and its 32 AckBits', 4, g.yR - 22);
    for (let i = 0; i <= WIN; i++) {
      const x = g.cx0 + i * g.cw;
      const seq = sim.latest < 0 ? -1 : u16(sim.latest - WIN + i);
      let got = false, pre = true;
      if (sim.latest >= 0) {
        got = i === WIN || sim.rRing[seq % RING] === seq;
        pre = u16(seq - sim.start) >= 32768;
      }
      c.lineWidth = 1.5;
      if (got) { c.fillStyle = col.pkt; c.fillRect(x, g.yR, g.cw - 2, 18); }
      else { c.strokeStyle = pre ? col.grid : col.text2; c.setLineDash(pre ? [2, 2] : []); c.strokeRect(x + 0.75, g.yR + 0.75, g.cw - 3.5, 16.5); c.setLineDash([]); }
    }
    c.font = '11px ' + mono; c.fillStyle = col.text2;
    if (sim.latest >= 0) {
      c.textAlign = 'left'; c.fillText('bit 31 = ' + u16(sim.latest - WIN), g.cx0, g.yR + 31);
      c.textAlign = 'right'; c.fillText('Ack = ' + sim.latest, w - 8, g.yR + 31);
    } else { c.textAlign = 'left'; c.fillText('waiting for the first packet', g.cx0, g.yR + 31); }
    // sender strip
    c.textAlign = 'left'; c.font = '12px ' + mono; c.fillStyle = col.text2;
    c.fillText('Sender: its last 33 packets', 4, g.yS - 22);
    for (let i = 0; i <= WIN; i++) {
      const x = g.cx0 + i * g.cw;
      if (sim.lastSent < 0) continue;
      const seq = u16(sim.lastSent - WIN + i);
      const sl = seq % RING;
      const known = sim.sSeq[sl] === seq;
      const st = known ? sim.sState[sl] : -1;
      const f = cellColor(st);
      c.lineWidth = 1.5;
      if (f) {
        c.fillStyle = f; c.fillRect(x, g.yS, g.cw - 2, 18);
        if (st === 2) { c.strokeStyle = col.surface; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x + 2, g.yS + 3); c.lineTo(x + g.cw - 4, g.yS + 15); c.moveTo(x + g.cw - 4, g.yS + 3); c.lineTo(x + 2, g.yS + 15); c.stroke(); }
      } else {
        c.strokeStyle = known ? col.text2 : col.grid; c.setLineDash(known ? [] : [2, 2]);
        c.strokeRect(x + 0.75, g.yS + 0.75, g.cw - 3.5, 16.5); c.setLineDash([]);
      }
    }
    c.font = '11px ' + mono; c.fillStyle = col.text2;
    if (sim.lastSent >= 0) {
      c.textAlign = 'left'; c.fillText(String(u16(sim.lastSent - WIN)), g.cx0, g.yS + 31);
      c.textAlign = 'right'; c.fillText('newest sent = ' + sim.lastSent, w - 8, g.yS + 31);
    }
    // legend
    const ly = H - 12;
    let lx = 8;
    c.textAlign = 'left';
    const leg = (label, f, kind) => {
      if (kind === 0) { c.fillStyle = f; c.fillRect(lx, ly - 5, 10, 10); }
      else { c.strokeStyle = f; c.lineWidth = 1.5; c.strokeRect(lx + 0.75, ly - 4.25, 8.5, 8.5); }
      c.fillStyle = col.text2; c.fillText(label, lx + 15, ly);
      lx += 15 + c.measureText(label).width + 12;
    };
    leg('acked', col.good, 0); leg('lost', col.bad, 0); leg('waiting', col.text2, 1); leg('bit set', col.pkt, 0);
  };

  const wrapEl = wrap;
  const cv = canvas(wrapEl, { height: H, draw });
  const update = () => {
    if (!sim) return;
    draw(cv);
    rdLatest.set(sim.latest < 0 ? '-' : String(sim.latest));
    rdLost.set(String(sim.lost));
    rdResent.set(String(sim.resent));
    const b = sim.latest < 0 ? 0 : buildAckBits(sim);
    rdBits.set(b.toString(2).padStart(32, '0').replace(/(.{8})(?=.)/g, '$1 '));
    rdCheck.set(sim.check || '-');
    rdWrap.set(sim.wrap || '-');
    rdEvent.set(sim.event || '-');
  };
  function syncPlay() { playBtn.textContent = playing ? 'Pause' : 'Play'; }

  const loop = rafLoop((dt) => { step(sim, dt * speed); update(); });

  const hit = (ev) => {
    const rc = cv.el.getBoundingClientRect();
    const x = ev.clientX - rc.left, y = ev.clientY - rc.top, g = geom(cv.w);
    let best = null, bd = 28;
    for (const p of sim.packets) {
      if (p.dead) continue;
      const py = p.dir === 0 ? g.yF : g.yB;
      const d = Math.hypot(pktX(g, p) - x, py - y);
      if (d < bd) { bd = d; best = p; }
    }
    return { x, y, p: best, g };
  };
  cv.el.addEventListener('pointerdown', (ev) => {
    const { p } = hit(ev);
    if (p) { p.dead = true; update(); }
  });
  cv.el.addEventListener('pointermove', (ev) => {
    const { x, y, p, g } = hit(ev);
    hover = p ? { p } : null;
    cv.el.style.cursor = p ? 'pointer' : 'default';
    let text = '';
    if (p) text = p.dir === 0 ? 'seq ' + p.seq + ', click to drop' : 'ack ' + p.ack + ', click to drop';
    else if (x >= g.cx0 && x <= g.cx0 + g.cw * (WIN + 1)) {
      const i = Math.min(WIN, Math.floor((x - g.cx0) / g.cw));
      if (Math.abs(y - (g.yR + 9)) < 12 && sim.latest >= 0) {
        const seq = u16(sim.latest - WIN + i);
        text = 'seq ' + seq + (i === WIN ? ' (Ack)' : ', bit ' + (WIN - 1 - i)) + ': ' + (i === WIN || sim.rRing[seq % RING] === seq ? 'received' : 'not received');
      } else if (Math.abs(y - (g.yS + 9)) < 12 && sim.lastSent >= 0) {
        const seq = u16(sim.lastSent - WIN + i), sl = seq % RING;
        text = 'seq ' + seq + ': ' + (sim.sSeq[sl] !== seq ? 'not sent' : ['waiting for an ack', 'acked', 'lost'][sim.sState[sl]]);
        if (sim.sSeq[sl] === seq && sim.sMsg[sl] >= 0) text += ', carries M' + sim.sMsg[sl];
      }
    }
    tip.style.display = text ? 'block' : 'none';
    if (text) { tip.textContent = text; tip.style.left = Math.min(Math.max(0, x + 10), Math.max(0, cv.w - tip.offsetWidth)) + 'px'; tip.style.top = Math.max(0, y - 34) + 'px'; }
    if (!loop.running) update();
  });
  cv.el.addEventListener('pointerleave', () => { hover = null; tip.style.display = 'none'; if (!loop.running) update(); });

  readCols();
  const offTheme = onTheme(() => { readCols(); update(); });
  reset(0);
  if (playing) loop.start();
  return {
    pause() { visible = false; loop.stop(); },
    resume() { visible = true; if (playing) loop.start(); },
    destroy() { loop.stop(); offTheme(); cv.destroy(); },
  };
}