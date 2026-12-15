// Netcode timeline: server truth, an interpolated remote player and a predicted local player on one time axis.
import { h, row, slider, button, readout, canvas, cssVar, rafLoop } from './ui.js';

const NAME = 'net-timeline';
const DT = 1 / 60;            // server tick and client input rate
const SEND_EVERY = 2;         // snapshots at 30 Hz
const SEND = DT * SEND_EVERY;
const WINDOW = 3;             // seconds shown
const HN = 360;               // step history ring (6 s)
const SN = 128;               // snapshot ring
const SPEED = 300;            // cm/s
const LIMIT = 290;            // track half length, cm
const KNOCK = 120;            // server-only knockback, cm
const EXTRAP = 0.1;           // extrapolate at most 100 ms, then hold
const SMOOTH = 0.1;           // visual offset decay time, s
const HITBOX = 40;            // half width, cm
const RANGE = 310;            // cm shown above and below the lane center
const LANE = 112, AXIS = 22, HEIGHT = LANE * 3 + AXIS;

const CSS = `
figure.demo[data-demo="net-timeline"] .demo-canvas { touch-action: pan-y; }
figure.demo[data-demo="net-timeline"] .nt-legend { display: flex; flex-wrap: wrap; gap: .2rem 1rem; margin: 0 0 .5rem; font-size: .8em; color: var(--demo-text-2); }
figure.demo[data-demo="net-timeline"] .nt-legend span { display: inline-flex; align-items: center; gap: .35rem; }
figure.demo[data-demo="net-timeline"] .nt-sw { display: inline-block; width: 18px; height: 0; border-top: 2px solid; }
figure.demo[data-demo="net-timeline"] .nt-sw.dash { border-top-style: dashed; }
figure.demo[data-demo="net-timeline"] .nt-sw.dot { border-top-style: dotted; }
figure.demo[data-demo="net-timeline"] .nt-mark { font-family: var(--font-mono); font-weight: bold; }
figure.demo[data-demo="net-timeline"] .nt-dot { display: inline-block; width: .6em; height: .6em; border-radius: 50%; margin-right: .3em; vertical-align: baseline; }
figure.demo[data-demo="net-timeline"] .demo-tooltip div:first-child { color: var(--demo-text-2); font-family: var(--font-mono); }
`;

function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Same movement code on client and server.
const move = (p, u) => Math.max(-LIMIT, Math.min(LIMIT, p + u * SPEED * DT));

export function mount(stage, ctx) {
  if (!document.getElementById('demo-css-' + NAME)) document.head.append(h('style', { id: 'demo-css-' + NAME, text: CSS }));

  const col = {};
  const P = { lat: 0.06, jit: 0.01, loss: 0.05, interp: 0.1 };
  const rand = rng(20261215);

  // Histories indexed by step % HN.
  const sR = new Float32Array(HN), sL = new Float32Array(HN);     // server truth
  const cR = new Float32Array(HN), cMode = new Uint8Array(HN);    // client view of R, 0 interp 1 extrap 2 hold
  const cL = new Float32Array(HN);                                // client display of L
  const S = new Float32Array(HN);                                 // server L after input n
  const Pp = new Float32Array(HN);                                // client predicted L after input n
  const U = new Int8Array(HN), TP = new Float64Array(HN);         // input and when the server runs it
  // Snapshots indexed by seq % SN.
  const snArr = new Float64Array(SN), snR = new Float32Array(SN), snV = new Float32Array(SN), snS = new Float32Array(SN);
  const snN = new Int32Array(SN), snLost = new Uint8Array(SN), snDone = new Uint8Array(SN);
  let newestSeq = -1, prevLost = false;
  // Events.
  const knockT = new Float64Array(8); let knockCount = 0;
  const corT = new Float64Array(8), corA = new Float32Array(8), corB = new Float32Array(8); let corCount = 0;
  const shots = [];

  let k = 0;
  let rPos = 0, rVel = 0, rTarget = 200, rNext = 0;
  let sCur = 0, lastProc = -1, pendingKnock = 0, nextKnock = 1.2;
  let pCur = 0, offL = 0, uCur = 1, uNext = 0, lastAck = -1, lastCorr = -1;
  let offR = 0, lastCR = 0, prevMode = 2;

  const delay = () => Math.max(0, P.lat + (rand() * 2 - 1) * P.jit);
  const got = (q, t) => { const j = q % SN; return !snLost[j] && snArr[j] <= t; };

  function reconcile(N, sv, t) {
    if (k - N >= HN) return;
    let st = sv;
    for (let n = N + 1; n <= k; n++) { st = move(st, U[n % HN]); Pp[n % HN] = st; }
    const err = st - pCur;
    lastAck = N;
    if (Math.abs(err) > 0.5) {
      const c = corCount++ % 8;
      corT[c] = t; corA[c] = pCur; corB[c] = st;
      lastCorr = Math.abs(err);
      if (Math.abs(err) > 300) offL = 0; else offL -= err; // snap if huge, else offset the mesh and decay
    }
    pCur = st;
  }

  function truthAt(time) {
    const f = time / DT, a = Math.floor(f);
    if (a < 0 || k - a >= HN - 1) return NaN;
    const b = Math.min(a + 1, k - 1);
    return sR[a % HN] + (sR[b % HN] - sR[a % HN]) * (f - a);
  }

  function step() {
    const t = k * DT, i = k % HN;
    // Client input #k: apply at once, store, send.
    if (t >= uNext) { const r = rand(); uCur = r < 0.42 ? 1 : r < 0.84 ? -1 : 0; uNext = t + 0.3 + rand() * 0.6; }
    if (pCur > 200 && uCur > 0) uCur = -1; else if (pCur < -200 && uCur < 0) uCur = 1;
    U[i] = uCur; pCur = move(pCur, uCur); Pp[i] = pCur;
    TP[i] = Math.max(k > 0 ? TP[(k - 1) % HN] : 0, t + delay()); // the server runs inputs in order

    // Server: remote player R moves on its own, L runs the inputs that have arrived.
    if (t >= rNext) { rTarget = (rand() < 0.5 ? -1 : 1) * (200 + rand() * 250); rNext = t + 0.4 + rand() * 0.6; }
    rVel += Math.max(-2500 * DT, Math.min(2500 * DT, rTarget - rVel));
    rPos += rVel * DT;
    if (Math.abs(rPos) > 270) { rPos = Math.sign(rPos) * 270; rVel = -rVel; rTarget = -rTarget; }
    if (t >= nextKnock) { pendingKnock += sCur > 0 ? -KNOCK : KNOCK; knockT[knockCount++ % 8] = t; nextKnock = t + 1.8 + rand() * 1.4; }
    while (lastProc < k && TP[(lastProc + 1) % HN] <= t + 1e-9) {
      const n = lastProc + 1;
      sCur = move(sCur, U[n % HN]) + pendingKnock; pendingKnock = 0;
      S[n % HN] = sCur; lastProc = n;
    }
    for (const s of shots) {
      if (!s.done && s.arr <= t) {
        s.done = true; s.cur = rPos; s.rew = truthAt(s.seen);
        s.hit = Math.abs(s.rew - s.seenPos) <= HITBOX; s.hitNow = Math.abs(s.cur - s.seenPos) <= HITBOX;
        shotOut();
      }
    }
    sR[i] = rPos; sL[i] = sCur;
    if (k % SEND_EVERY === 0) {
      const q = k / SEND_EVERY, j = q % SN;
      const cont = 0.5, p = P.loss >= 1 ? 1 : Math.min(1, P.loss * (1 - cont) / (1 - P.loss)); // bursty loss with the chosen average
      const lost = P.loss > 0 && (prevLost ? rand() < cont : rand() < p);
      prevLost = lost;
      snLost[j] = lost ? 1 : 0; snDone[j] = 0; snArr[j] = t + delay();
      snR[j] = rPos; snV[j] = rVel; snN[j] = lastProc; snS[j] = sCur;
      newestSeq = q;
    }

    // Client receives snapshots. Each one carries R and the ack for L.
    for (let q = Math.max(0, newestSeq - 60); q <= newestSeq; q++) {
      const j = q % SN;
      if (!snDone[j] && got(q, t)) { snDone[j] = 1; if (snN[j] > lastAck) reconcile(snN[j], snS[j], t); }
    }
    offL *= Math.exp(-DT / SMOOTH);
    cL[i] = pCur + offL;

    // Client renders R at render time = newest server time - interpolation delay.
    const rt = t - P.lat - P.interp;
    let a = -1, b = -1;
    const lo = Math.max(0, newestSeq - SN + 2);
    let qa = Math.min(Math.floor(rt / SEND), newestSeq);
    for (let q = qa; q >= lo && q >= qa - 40; q--) if (got(q, t)) { a = q; break; }
    for (let q = Math.max(qa + 1, lo); q <= newestSeq; q++) if (got(q, t)) { b = q; break; }
    let pos, mode;
    if (a >= 0 && b >= 0) {
      const ta = a * SEND, al = (rt - ta) / (b * SEND - ta);
      pos = snR[a % SN] + (snR[b % SN] - snR[a % SN]) * al; mode = 0;
    } else if (a >= 0) {
      const ahead = rt - a * SEND;
      pos = snR[a % SN] + snV[a % SN] * Math.min(Math.max(ahead, 0), EXTRAP); mode = ahead <= EXTRAP ? 1 : 2;
    } else { pos = lastCR; mode = 2; }
    if (mode !== prevMode) offR = lastCR - pos; // blend to the new source over a few frames
    offR *= Math.exp(-DT / SMOOTH);
    prevMode = mode; lastCR = pos + offR;
    cR[i] = lastCR; cMode[i] = mode;
    k++;
  }

  function fire() {
    const t = (k - 1) * DT;
    const s = { ft: t, seen: t - P.lat - P.interp, seenPos: cR[(k - 1) % HN], arr: t + delay(), done: false };
    shots.push(s); if (shots.length > 4) shots.shift();
    shotOut();
  }

  // UI
  const r1 = row(stage);
  const ms = (v) => v + ' ms';
  slider(r1, { label: 'One-way latency', min: 0, max: 200, step: 5, value: 60, fmt: ms }, (v) => { P.lat = v / 1000; info(); });
  slider(r1, { label: 'Jitter', min: 0, max: 80, step: 5, value: 10, fmt: (v) => '±' + v + ' ms' }, (v) => { P.jit = v / 1000; info(); });
  slider(r1, { label: 'Packet loss', min: 0, max: 30, step: 1, value: 5, fmt: (v) => v + '%' }, (v) => { P.loss = v / 100; });
  slider(r1, { label: 'Interpolation delay', min: 0, max: 250, step: 5, value: 100, fmt: ms }, (v) => { P.interp = v / 1000; info(); });
  const r2 = row(stage);
  const playBtn = button(r2, 'Pause', () => { running ? stop() : start(); });
  button(r2, 'Fire', () => { fire(); if (!running) { for (let n = 0; n < 30; n++) step(); draw(cv); } });
  const oRtt = readout(r2, 'RTT');
  const oInterp = readout(r2, 'interp delay');
  const oCorr = readout(r2, 'last correction');
  const oShot = readout(r2, 'shot');
  const bufNote = h('span', { class: 'demo-readout' });
  r2.append(bufNote);

  const sw = (cls, color, label) => h('span', {}, h('i', { class: cls, style: 'border-color: ' + color + '; color: ' + color }), label);
  const mark = (ch, color, label) => h('span', {}, h('i', { class: 'nt-mark', style: 'color: ' + color, text: ch }), label);
  stage.append(h('div', { class: 'nt-legend' },
    sw('nt-sw', 'var(--demo-1)', 'remote player R'),
    sw('nt-sw', 'var(--demo-2)', 'local player L'),
    sw('nt-sw dash', 'var(--demo-text-2)', 'server state'),
    sw('nt-sw', 'var(--demo-warning)', 'extrapolating'),
    sw('nt-sw dot', 'var(--demo-serious)', 'holding'),
    mark('|', 'var(--demo-3)', 'snapshot arrives'),
    mark('×', 'var(--demo-critical)', 'snapshot lost')));

  function info() {
    oRtt.set(Math.round(2 * P.lat * 1000) + ' ms');
    oInterp.set(Math.round(P.interp * 1000) + ' ms');
    const need = Math.round((2 * SEND + P.jit) * 1000);
    const ok = P.interp * 1000 >= need;
    bufNote.replaceChildren(h('i', { class: 'nt-dot', style: 'background: var(' + (ok ? '--demo-good' : '--demo-warning') + ')' }),
      (ok ? 'covers' : 'below') + ' 2 send intervals + jitter = ' + need + ' ms');
  }
  function corrOut() { oCorr.set(lastCorr < 0 ? 'none yet' : Math.round(lastCorr) + ' cm'); }
  function shotOut() {
    const s = shots[shots.length - 1];
    if (!s) { oShot.set('press Fire'); return; }
    if (!s.done) { oShot.set('in flight'); return; }
    const back = Math.round((s.arr - s.seen) * 1000);
    oShot.set('rewound ' + back + ' ms, ' + (s.hit ? 'hit' : 'miss') + (s.hit && !s.hitNow ? ' (miss without rewind)' : ''));
  }

  const wrap = stage.appendChild(h('div', { style: 'position: relative' }));
  const tip = h('div', { class: 'demo-tooltip', style: 'display: none' });
  const tipLines = [h('div'), h('div'), h('div'), h('div')];
  tip.append(...tipLines);
  let hoverX = -1;

  const cv = canvas(wrap, { height: HEIGHT, draw: (st) => draw(st) });
  wrap.append(tip);
  cv.el.setAttribute('role', 'img');
  cv.el.setAttribute('aria-label', 'Three lanes over the last 3 seconds: server positions of players R and L, the client view of R interpolated from snapshots, and the client view of L predicted and corrected.');
  cv.el.addEventListener('pointermove', (e) => { hoverX = e.offsetX; draw(cv); });
  cv.el.addEventListener('pointerleave', () => { hoverX = -1; tip.style.display = 'none'; draw(cv); });

  function readColors() {
    for (const n of ['--demo-1', '--demo-2', '--demo-3', '--demo-text', '--demo-text-2', '--demo-grid', '--demo-border', '--demo-warning', '--demo-serious', '--demo-critical', '--font-mono'])
      col[n] = cssVar(stage, n);
    col.font = getComputedStyle(stage).fontFamily;
  }

  function draw(st) {
    const g = st.ctx, w = st.w;
    if (!col['--demo-1']) readColors();
    g.clearRect(0, 0, w, HEIGHT);
    const x0 = 8, x1 = w - 10, pw = x1 - x0;
    const K = k - 1, tNow = K * DT;
    const X = (time) => x1 - (tNow - time) / WINDOW * pw;
    const Y = (lane, p) => lane * LANE + 30 + (1 - (p + RANGE) / (2 * RANGE)) * (LANE - 38);
    const k0 = Math.max(0, K - Math.round(WINDOW / DT));
    const small = '11px ' + col.font, mono = '11px ' + col['--font-mono'];

    // Grid: lane frames, zero lines, one vertical per second.
    g.lineWidth = 1;
    g.strokeStyle = col['--demo-grid'];
    for (let s2 = 0; s2 <= WINDOW; s2++) { const x = Math.round(x1 - s2 / WINDOW * pw) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LANE * 3); g.stroke(); }
    for (let l = 0; l < 3; l++) { const y = Math.round(Y(l, 0)) + 0.5; g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); }
    g.strokeStyle = col['--demo-border'];
    for (let l = 1; l < 3; l++) { g.beginPath(); g.moveTo(0, l * LANE + 0.5); g.lineTo(w, l * LANE + 0.5); g.stroke(); }
    g.font = small; g.fillStyle = col['--demo-text-2']; g.textBaseline = 'middle';
    g.textAlign = 'center';
    for (let s2 = 0; s2 <= WINDOW; s2++) { const x = x1 - s2 / WINDOW * pw; g.textAlign = s2 === 0 ? 'right' : s2 === WINDOW ? 'left' : 'center'; g.fillText(s2 === 0 ? 'now' : '-' + s2 + ' s', s2 === 0 ? x1 + 6 : x, LANE * 3 + 12); }
    g.textAlign = 'left'; g.fillStyle = col['--demo-text'];
    const titles = ['Server: truth', 'Client: remote player R, interpolated', 'Client: local player L, predicted'];
    for (let l = 0; l < 3; l++) g.fillText(titles[l], x0, l * LANE + 10);

    const line = (lane, arr, color, dashed, from = k0, to = K) => {
      if (to <= from) return;
      g.strokeStyle = color; g.lineWidth = 2; g.setLineDash(dashed ? [5, 4] : []);
      g.globalAlpha = dashed ? 0.6 : 1;
      g.beginPath();
      for (let m = from; m <= to; m++) { const x = X(m * DT), y = Y(lane, arr[m % HN]); m === from ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    };

    // Lane 1: server truth.
    line(0, sR, col['--demo-1']); line(0, sL, col['--demo-2']);
    g.fillStyle = col['--demo-text-2']; g.font = small;
    for (let n = 0; n < Math.min(knockCount, 8); n++) {
      const x = X(knockT[n]); if (x < x0 || x > x1) continue;
      g.beginPath(); g.moveTo(x - 4, 20); g.lineTo(x + 4, 20); g.lineTo(x, 26); g.fill();
      g.textAlign = x > x1 - 70 ? 'right' : 'left'; g.fillText('knockback', x + (x > x1 - 70 ? -7 : 7), 23);
    }
    // Lane 2: truth dashed, rendered R colored by state.
    line(1, sR, col['--demo-1'], true);
    if (K > k0) {
      g.lineWidth = 2;
      let m = k0;
      while (m < K) {
        const md = cMode[m % HN];
        let e = m; while (e < K && cMode[(e + 1) % HN] === md) e++;
        g.strokeStyle = md === 0 ? col['--demo-1'] : md === 1 ? col['--demo-warning'] : col['--demo-serious'];
        g.setLineDash(md === 2 ? [2, 3] : []);
        g.beginPath();
        for (let n = m; n <= Math.min(e + 1, K); n++) { const x = X(n * DT), y = Y(1, cR[n % HN]); n === m ? g.moveTo(x, y) : g.lineTo(x, y); }
        g.stroke();
        m = e + 1;
      }
      g.setLineDash([]);
    }
    const tb = 2 * LANE - 7;
    g.lineWidth = 1.5; g.font = mono; g.textAlign = 'center';
    for (let q = Math.max(0, newestSeq - SN + 1); q <= newestSeq; q++) {
      const j = q % SN;
      if (snLost[j]) { const x = X(q * SEND + P.lat); if (x < x0 || x > x1) continue; g.fillStyle = col['--demo-critical']; g.fillText('×', x, tb); }
      else if (snArr[j] <= tNow) { const x = X(snArr[j]); if (x < x0 || x > x1) continue; g.strokeStyle = col['--demo-3']; g.beginPath(); g.moveTo(x, tb - 5); g.lineTo(x, tb + 4); g.stroke(); }
    }
    // Lane 3: acked server state dashed (ends one RTT ago), display solid.
    line(2, S, col['--demo-2'], true, k0, Math.min(lastAck, K));
    line(2, cL, col['--demo-2']);
    g.lineWidth = 1; g.setLineDash([2, 3]); g.strokeStyle = col['--demo-text'];
    for (let n = 0; n < Math.min(corCount, 8); n++) {
      const x = X(corT[n]); if (x < x0 || x > x1) continue;
      g.beginPath(); g.moveTo(x, Y(2, corA[n])); g.lineTo(x, Y(2, corB[n])); g.stroke();
    }
    g.setLineDash([]);

    // Brackets: how far behind the view of R is, and the inputs not yet acked.
    const bracket = (lane, ta, label) => {
      const xa = Math.max(x0, X(ta)), y = lane * LANE + 10;
      g.strokeStyle = col['--demo-text-2']; g.lineWidth = 1;
      g.beginPath(); g.moveTo(xa, y - 4); g.lineTo(xa, y + 4); g.moveTo(xa, y); g.lineTo(x1, y); g.moveTo(x1, y - 4); g.lineTo(x1, y + 4); g.stroke();
      g.fillStyle = col['--demo-text-2']; g.font = small; g.textAlign = 'right'; g.fillText(label, xa - 5, y);
    };
    bracket(1, tNow - P.lat - P.interp, Math.round((P.lat + P.interp) * 1000) + ' ms behind');
    if (lastAck >= 0) bracket(2, lastAck * DT, 'unacked inputs');

    // Shots: where the shooter saw R, and the server's current and rewound hitbox.
    for (const s of shots) {
      const xf = X(s.ft);
      if (xf >= x0 && xf <= x1) {
        const y = Y(1, s.seenPos);
        g.strokeStyle = col['--demo-text']; g.lineWidth = 1.5;
        g.beginPath(); g.arc(xf, y, 6, 0, Math.PI * 2); g.moveTo(xf - 9, y); g.lineTo(xf + 9, y); g.moveTo(xf, y - 9); g.lineTo(xf, y + 9); g.stroke();
      }
      if (!s.done) continue;
      const xa = X(s.arr), xs = X(s.seen);
      if (xa < x0 - 20 || isNaN(s.rew)) continue;
      const bh = (HITBOX * 2) / (2 * RANGE) * (LANE - 38), bw = 10;
      const yc = Y(0, s.cur), yr = Y(0, s.rew);
      g.setLineDash([2, 3]); g.strokeStyle = col['--demo-text']; g.lineWidth = 1;
      g.beginPath(); g.moveTo(xs, yr); g.lineTo(xa - bw, yr); g.stroke();
      g.setLineDash([]);
      g.fillStyle = col['--demo-text']; g.beginPath(); g.arc(xs, yr, 3, 0, Math.PI * 2); g.fill();
      g.lineWidth = 2; g.strokeStyle = col['--demo-1'];
      g.strokeRect(xa - bw / 2, yc - bh / 2, bw, bh);
      g.setLineDash([3, 2]); g.strokeStyle = col['--demo-text'];
      g.strokeRect(xa - bw / 2, yr - bh / 2, bw, bh);
      g.setLineDash([]);
      g.fillStyle = col['--demo-text']; g.font = small; g.textAlign = 'left';
      const below = yr > yc;
      g.fillText('rewound', xa + 8, yr + (below ? 8 : -8));
      g.fillText('now', xa + 8, yc + (below ? -8 : 8));
    }

    // Hover crosshair and tooltip.
    if (hoverX >= x0 && hoverX <= x1) {
      const ht = tNow - (x1 - hoverX) / pw * WINDOW, m = Math.round(ht / DT);
      if (m >= k0 && m <= K) {
        g.strokeStyle = col['--demo-text-2']; g.lineWidth = 1;
        g.beginPath(); g.moveTo(Math.round(hoverX) + 0.5, 0); g.lineTo(Math.round(hoverX) + 0.5, LANE * 3); g.stroke();
        const j = m % HN, cm = (v) => Math.round(v) + ' cm';
        tipLines[0].textContent = ((ht - tNow) * 1000).toFixed(0) + ' ms';
        tipLines[1].textContent = 'Server: R ' + cm(sR[j]) + ', L ' + cm(sL[j]);
        tipLines[2].textContent = 'Client R: ' + cm(cR[j]) + ', ' + ['interpolating', 'extrapolating', 'holding'][cMode[j]];
        tipLines[3].textContent = 'Client L: ' + cm(cL[j]) + (m <= lastAck ? ', server after this input ' + cm(S[j]) : ', not acked yet');
        tip.style.display = 'block';
        const tw = tip.offsetWidth;
        tip.style.left = Math.max(0, Math.min(w - tw, hoverX + 12 > w - tw ? hoverX - tw - 12 : hoverX + 12)) + 'px';
        tip.style.top = '8px';
      }
    }
    corrOut();
  }

  // Start 4 s in so the lanes are full, with one shot already resolved.
  for (let n = 0; n < 240; n++) { if (n === 150) fire(); step(); }
  info(); shotOut(); corrOut();
  draw(cv);

  let acc = 0, running = false, visible = true;
  const loop = rafLoop((dt) => { acc += dt; while (acc >= DT) { step(); acc -= DT; } draw(cv); });
  function start() { running = true; playBtn.textContent = 'Pause'; if (visible) loop.start(); }
  function stop() { running = false; playBtn.textContent = 'Play'; loop.stop(); }
  if (ctx.reducedMotion) stop(); else start();

  return {
    pause() { visible = false; loop.stop(); },
    resume() { visible = true; if (running) loop.start(); },
    destroy() { loop.stop(); cv.destroy(); },
  };
}