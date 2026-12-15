import { h, row, slider, button, choice, readout, cssVar, rafLoop } from './ui.js';

// Gimbal rig and FRotator lerp vs FQuat::Slerp. All math is in Unreal coordinates
// (X forward, Y right, Z up, left-handed). The root group swaps Y and Z, a reflection,
// so the screen shows the left-handed frame as it is.
const NAME = 'quat-gimbal';
const VIEW_H = 380;
const D = Math.PI / 180;
const S = 'figure.demo[data-demo="' + NAME + '"] ';
const CSS =
  S + '.qg-view { position: relative; height: ' + VIEW_H + 'px; touch-action: none; }' +
  S + '.qg-view canvas { display: block; }' +
  S + '.qg-label { position: absolute; left: 0; top: 0; pointer-events: none; font-size: .78em; color: var(--demo-text-2); white-space: nowrap; }' +
  S + '.qg-legend { display: flex; flex-wrap: wrap; gap: .3rem 1rem; align-items: center; margin: 0 0 .3rem; font-size: .85em; color: var(--demo-text-2); }' +
  S + '.qg-key { display: inline-flex; align-items: center; gap: .4rem; }' +
  S + '.qg-sw { width: 16px; height: 0; border-top: 3px solid; }' +
  S + '.qg-lock { font-weight: 600; color: var(--demo-warning); }' +
  S + '.qg-free { color: var(--demo-text-2); }';

// FRotationMatrix rows for FRotator(P, Y, R): X axis, Y axis, Z axis (RotationTranslationMatrix.h).
function rotRows(P, Y, R, o) {
  const SP = Math.sin(P * D), CP = Math.cos(P * D), SY = Math.sin(Y * D), CY = Math.cos(Y * D), SR = Math.sin(R * D), CR = Math.cos(R * D);
  o[0] = CP * CY; o[1] = CP * SY; o[2] = SP;
  o[3] = SR * SP * CY - CR * SY; o[4] = SR * SP * SY + CR * CY; o[5] = -SR * CP;
  o[6] = -(CR * SP * CY + SR * SY); o[7] = CY * SR - CR * SP * SY; o[8] = CR * CP;
  return o;
}
// Column form: the rows above become the columns, so M * (1,0,0) is the X axis.
function toMat4(r, m) { return m.set(r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 0, 0, 0, 1); }
// FRotator::NormalizeAxis: (-180, 180].
function normAxis(a) { a = ((a + 180) % 360 + 360) % 360 - 180; return a === -180 ? 180 : a; }

{ // self-check against known FRotator results
  const r = rotRows(0, 90, 0, new Float64Array(9));
  console.assert(Math.abs(r[1] - 1) < 1e-9, NAME + ': yaw 90 should face +Y');
  rotRows(90, 0, 0, r);
  console.assert(Math.abs(r[2] - 1) < 1e-9, NAME + ': pitch 90 should face +Z');
  console.assert(normAxis(270) === -90 && normAxis(-180) === 180, NAME + ': normAxis');
}

const PAIRS = {
  roll: { label: 'Yaw and roll', A: [30, 0, 0], B: [30, 150, 150] },
  // B is the same orientation as pitch 110: only 40 degrees from A, but yaw and roll each sweep 180.
  over: { label: 'Past straight up', A: [70, 0, 0], B: [70, 180, 180] },
  pitch: { label: 'Yaw and pitch', A: [0, 0, 0], B: [80, 170, 0] },
  small: { label: 'Small turn', A: [10, -20, 0], B: [25, 20, 0] },
};
const TRACE_N = 160, TIP = 1.4;

export async function mount(stage, ctx) {
  const THREE = await ctx.three();
  stage.appendChild(h('style', { text: CSS }));
  const col = (n) => new THREE.Color(cssVar(stage, '--demo-' + n));
  const C = { yaw: col(1), pitch: col(2), roll: col(3), fwd: col(4), lerp: col(5), slerp: col(6), text2: new THREE.Color(cssVar(stage, '--demo-text-2')) };

  // Controls
  let mode = 'rig', yaw = 30, pitch = 90, roll = 0, pair = 'roll', t = 0, playing = false, hold = 0, dirty = true;
  const r1 = row(stage);
  choice(r1, 'Mode', [{ value: 'rig', label: 'Gimbal rig' }, { value: 'interp', label: 'Interpolate A to B' }], mode, (v) => setMode(v));
  const rigRow = row(stage), intRow = row(stage);
  const sY = slider(rigRow, { label: 'Yaw', min: -180, max: 180, value: yaw, fmt: (v) => v + '°' }, (v) => { yaw = v; dirty = true; });
  const sP = slider(rigRow, { label: 'Pitch', min: -90, max: 90, value: pitch, fmt: (v) => v + '°' }, (v) => { pitch = v; dirty = true; });
  const sR = slider(rigRow, { label: 'Roll', min: -180, max: 180, value: roll, fmt: (v) => v + '°' }, (v) => { roll = v; dirty = true; });
  button(rigRow, 'Pitch 0', () => { pitch = 0; sP.set(0); dirty = true; });
  button(rigRow, 'Pitch 90', () => { pitch = 90; sP.set(90); dirty = true; });
  choice(intRow, 'A to B', Object.entries(PAIRS).map(([value, p]) => ({ value, label: p.label })), pair, (v) => { pair = v; buildTraces(); dirty = true; });
  const sT = slider(intRow, { label: 't', min: 0, max: 1, step: 0.01, value: 0, fmt: (v) => v.toFixed(2) }, (v) => { t = v; setPlaying(false); dirty = true; });
  const playBtn = button(intRow, 'Play', () => setPlaying(!playing));

  const legend = stage.appendChild(h('div', { class: 'qg-legend' }));
  const outRow = row(stage);
  const status = outRow.appendChild(h('span', { class: 'demo-readout' }));
  const rotOut = readout(outRow, 'FRotator');
  const gapOut = readout(outRow, 'Tip gap');

  // Renderer
  const wrap = stage.appendChild(h('div', { class: 'qg-view' }));
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  wrap.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(-1.6, 3.0, 4.4); // UE (-1.6, 4.4, 3.0): from the right side, X forward points to screen right
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.1, 0);
  controls.enablePan = false; controls.minDistance = 3; controls.maxDistance = 12;
  controls.update();
  controls.addEventListener('change', () => { dirty = true; });
  scene.add(new THREE.AmbientLight(0xffffff, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(3, 5, 2); scene.add(sun);

  const root = new THREE.Group();
  root.matrixAutoUpdate = false;
  root.matrix.set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1); // UE (x, y, z) -> three (x, z, y)
  scene.add(root);

  // Ground grid in the UE XY plane (three XZ), outside the root.
  const grid = new THREE.GridHelper(4, 8, C.text2, C.text2);
  grid.material.transparent = true; grid.material.opacity = 0.18;
  grid.position.y = -1.7;
  scene.add(grid);

  const basic = (c, o) => new THREE.MeshBasicMaterial(o ? { color: c, transparent: true, opacity: o } : { color: c });
  const UPY = new THREE.Vector3(0, 1, 0);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 12).translate(0, 0.5, 0);
  const cone = new THREE.ConeGeometry(1, 1, 16).translate(0, 0.5, 0);
  function arrow(color, rad) {
    const g = new THREE.Group(), m = basic(color);
    const shaft = new THREE.Mesh(cyl, m), head = new THREE.Mesh(cone, m);
    g.add(shaft, head);
    const dir = new THREE.Vector3();
    g.point = (x, y, z) => {
      dir.set(x, y, z);
      const len = dir.length();
      g.visible = len > 1e-4;
      if (!g.visible) return;
      const hl = Math.min(0.2, len * 0.4);
      shaft.scale.set(rad, len - hl, rad);
      head.position.y = len - hl; head.scale.set(rad * 2.8, hl, rad * 2.8);
      g.quaternion.setFromUnitVectors(UPY, dir.divideScalar(len));
    };
    return g;
  }
  function line(color, ax, len, rad) { const a = arrow(color, rad); a.point(ax[0] * len, ax[1] * len, ax[2] * len); return a; }

  // World axes, grey, labelled in text.
  const axes = new THREE.Group(); root.add(axes);
  axes.add(line(C.text2, [1, 0, 0], 2.3, 0.008), line(C.text2, [0, 1, 0], 2.3, 0.008), line(C.text2, [0, 0, 1], 2.3, 0.008));

  // Labels: HTML spans placed at projected UE points.
  const labels = [];
  const label = (text, x, y, z) => { const el = wrap.appendChild(h('span', { class: 'qg-label', text })); const l = { el, p: new THREE.Vector3(x, y, z), on: true }; labels.push(l); return l; };
  const axisLabels = [label('X forward', 2.45, 0, 0), label('Y right', 0, 2.45, 0), label('Z up', 0, 0, 2.45)];

  // Rings: each drawn perpendicular to the axis it turns around, with a knob so its own spin shows.
  const RING = { yaw: 1.62, pitch: 1.42, roll: 1.22 };
  function ring(radius, color, normal) {
    const g = new THREE.Group();
    const torus = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.035, 10, 96), basic(color));
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), basic(color));
    knob.position.set(radius, 0, 0);
    const ax = arrow(color, 0.012); ax.position.set(0, 0, -radius - 0.25); ax.point(0, 0, 2 * radius + 0.5);
    const inner = new THREE.Group(); inner.add(torus, knob, ax);
    if (normal === 'y') inner.rotation.x = -Math.PI / 2; // ring normal along +Y, knob stays on +X
    if (normal === 'x') { inner.rotation.y = Math.PI / 2; knob.position.set(-radius, 0, 0); } // normal +X, knob lands on +Z
    g.add(inner);
    root.add(g);
    return g;
  }
  const rigGroup = new THREE.Group(); root.add(rigGroup);
  const ringYaw = ring(RING.yaw, C.yaw, 'z'), ringPitch = ring(RING.pitch, C.pitch, 'y'), ringRoll = ring(RING.roll, C.roll, 'x');
  [ringYaw, ringPitch, ringRoll].forEach((g) => { root.remove(g); rigGroup.add(g); });

  // Small plane: body along +X, wings along Y, fin up +Z.
  const plane = new THREE.Group();
  const grey = new THREE.MeshLambertMaterial({ color: C.text2 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 0.12), grey);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.86, 0.03), grey);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.24), grey); fin.position.set(-0.32, 0, 0.16);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.03), grey); tail.position.set(-0.34, 0, 0);
  const fwd = arrow(C.fwd, 0.03); fwd.point(1.08, 0, 0);
  plane.add(body, wing, fin, tail, fwd);
  rigGroup.add(plane);
  const fwdLabel = label('Forward +X', 0, 0, 0);

  // Interpolation part.
  const intGroup = new THREE.Group(); root.add(intGroup);
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(TIP, 24, 16), new THREE.MeshBasicMaterial({ color: C.text2, wireframe: true, transparent: true, opacity: 0.07 }));
  intGroup.add(sphere);
  const arrLerp = arrow(C.lerp, 0.03), arrSlerp = arrow(C.slerp, 0.03);
  intGroup.add(arrLerp, arrSlerp);
  const dotA = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), basic(C.text2)), dotB = dotA.clone();
  intGroup.add(dotA, dotB);
  const labA = label('A', 0, 0, 0), labB = label('B', 0, 0, 0);
  let tubeL = null, tubeS = null;

  const rows9 = new Float64Array(9), mat = new THREE.Matrix4();
  const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), q = new THREE.Quaternion();
  const v3 = new THREE.Vector3(), v3b = new THREE.Vector3();
  const lerpRot = (A, B, k, o) => { for (let i = 0; i < 3; i++) o[i] = A[i] + normAxis(B[i] - A[i]) * k; return o; }; // FMath::Lerp on FRotator
  const rotTmp = [0, 0, 0];
  function tipLerp(k, out) { const p = PAIRS[pair]; lerpRot(p.A, p.B, k, rotTmp); rotRows(rotTmp[0], rotTmp[1], rotTmp[2], rows9); return out.set(rows9[0], rows9[1], rows9[2]).multiplyScalar(TIP); }
  function tipSlerp(k, out) { q.slerpQuaternions(qA, qB, k); return out.set(1, 0, 0).applyQuaternion(q).multiplyScalar(TIP); } // three's slerp flips sign like FQuat::Slerp
  function buildTraces() {
    const p = PAIRS[pair];
    qA.setFromRotationMatrix(toMat4(rotRows(p.A[0], p.A[1], p.A[2], rows9), mat));
    qB.setFromRotationMatrix(toMat4(rotRows(p.B[0], p.B[1], p.B[2], rows9), mat));
    const ptsL = [], ptsS = [];
    for (let i = 0; i <= TRACE_N; i++) { ptsL.push(tipLerp(i / TRACE_N, new THREE.Vector3())); ptsS.push(tipSlerp(i / TRACE_N, new THREE.Vector3())); }
    for (const tb of [tubeL, tubeS]) if (tb) { intGroup.remove(tb); tb.geometry.dispose(); }
    tubeL = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsL), TRACE_N, 0.018, 6), basic(C.lerp));
    tubeS = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsS), TRACE_N, 0.018, 6), basic(C.slerp));
    intGroup.add(tubeL, tubeS);
    dotA.position.copy(ptsS[0]); dotB.position.copy(ptsS[TRACE_N]);
    labA.p.copy(ptsS[0]).multiplyScalar(1.12); labB.p.copy(ptsS[TRACE_N]).multiplyScalar(1.12);
  }
  buildTraces();

  function key(n, text) { return h('span', { class: 'qg-key' }, h('span', { class: 'qg-sw', style: 'border-color: var(--demo-' + n + ')' }), h('span', { text })); }
  function setLegend() {
    legend.replaceChildren(...(mode === 'rig'
      ? [key(1, 'Yaw ring, turns around Z'), key(2, 'Pitch ring, around Y'), key(3, 'Roll ring, around X'), key(4, 'Forward')]
      : [key(5, 'FMath::Lerp on FRotator'), key(6, 'FQuat::Slerp')]));
  }
  function setPlaying(on) { playing = on && mode === 'interp'; playBtn.textContent = playing ? 'Pause' : 'Play'; if (playing && t >= 1) t = 0; hold = 0; }
  function setMode(m) {
    mode = m;
    rigRow.style.display = m === 'rig' ? '' : 'none';
    intRow.style.display = m === 'interp' ? '' : 'none';
    rigGroup.visible = m === 'rig'; intGroup.visible = m === 'interp';
    status.style.display = m === 'rig' ? '' : 'none';
    gapEl.style.display = m === 'interp' ? '' : 'none';
    fwdLabel.on = m === 'rig';
    labA.on = labB.on = m === 'interp';
    setLegend();
    if (m === 'interp' && !ctx.reducedMotion) { t = 0; sT.set(0); setPlaying(true); } else setPlaying(false);
    dirty = true;
  }
  const gapEl = outRow.lastElementChild;

  const rr = new Float64Array(9);
  function updateRig() {
    // Nested: yaw ring carries the pitch ring, which carries the roll ring and the model.
    ringYaw.quaternion.setFromRotationMatrix(toMat4(rotRows(0, yaw, 0, rr), mat));
    ringPitch.quaternion.setFromRotationMatrix(toMat4(rotRows(pitch, yaw, 0, rr), mat));
    const full = toMat4(rotRows(pitch, yaw, roll, rr), mat);
    ringRoll.quaternion.setFromRotationMatrix(full);
    plane.quaternion.setFromRotationMatrix(full);
    fwdLabel.p.set(rr[0], rr[1], rr[2]).multiplyScalar(1.3);
    const apart = Math.acos(Math.min(1, Math.abs(rr[2]))) / D; // angle between world Z (yaw axis) and model X (roll axis)
    if (apart < 0.5) {
      status.className = 'demo-readout qg-lock';
      status.textContent = '⚠ Gimbal lock: Yaw and Roll turn around the same axis';
    } else {
      status.className = 'demo-readout qg-free';
      status.textContent = 'Yaw and Roll axes ' + apart.toFixed(0) + '° apart';
    }
    rotOut.set('P ' + pitch + ' Y ' + yaw + ' R ' + roll);
  }
  function updateInterp() {
    tipLerp(t, v3); tipSlerp(t, v3b);
    arrLerp.point(v3.x, v3.y, v3.z); arrSlerp.point(v3b.x, v3b.y, v3b.z);
    const p = PAIRS[pair]; lerpRot(p.A, p.B, t, rotTmp);
    rotOut.set('P ' + rotTmp[0].toFixed(0) + ' Y ' + rotTmp[1].toFixed(0) + ' R ' + rotTmp[2].toFixed(0) + ' at t ' + t.toFixed(2));
    gapOut.set((v3.angleTo(v3b) / D).toFixed(1) + '°');
  }

  const proj = new THREE.Vector3();
  let W = 1;
  function render() {
    if (mode === 'rig') updateRig(); else updateInterp();
    renderer.render(scene, camera);
    for (const l of labels) {
      if (!l.on) { l.el.style.display = 'none'; continue; }
      proj.set(l.p.x, l.p.z, l.p.y).project(camera); // UE -> three
      if (proj.z > 1) { l.el.style.display = 'none'; continue; }
      l.el.style.display = '';
      const hw = l.el.offsetWidth / 2, x = Math.min(Math.max((proj.x * 0.5 + 0.5) * W, hw + 2), W - hw - 2);
      l.el.style.transform = 'translate(' + (x - hw).toFixed(1) + 'px,' + (Math.min(Math.max((-proj.y * 0.5 + 0.5) * VIEW_H - 9, 0), VIEW_H - 18)).toFixed(1) + 'px)';
    }
  }

  const ro = new ResizeObserver(() => {
    W = Math.max(1, wrap.clientWidth);
    renderer.setSize(W, VIEW_H);
    camera.aspect = W / VIEW_H;
    camera.fov = 2 * Math.atan(Math.tan(21 * D) * Math.max(1, 1.15 / camera.aspect)) / D; // keep the rig in frame on narrow screens
    camera.updateProjectionMatrix();
    dirty = true;
  });
  ro.observe(wrap);

  const loop = rafLoop((dt) => {
    if (playing) {
      if (t < 1) { t = Math.min(1, t + dt / 3); sT.set(t); }
      else if ((hold += dt) > 1) { t = 0; hold = 0; }
      dirty = true;
    }
    if (dirty) { dirty = false; render(); }
  });
  setMode('rig');
  render();
  loop.start();

  return {
    pause() { loop.stop(); },
    resume() { dirty = true; loop.start(); },
    destroy() { loop.stop(); ro.disconnect(); controls.dispose(); renderer.dispose(); },
  };
}