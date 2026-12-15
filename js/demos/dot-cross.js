import { h, row, slider, choice, check, readout, cssVar, rafLoop } from './ui.js';

// Dot and cross product, and FTransform local/world, in Unreal coordinates (X forward, Y right, Z up,
// left-handed). The root group swaps Y and Z, a reflection, so the screen shows the left-handed frame as it is.
const NAME = 'dot-cross';
const VIEW_H = 380;
const D = Math.PI / 180;
const CM = 0.01; // scene units per cm in transform mode
const S = 'figure.demo[data-demo="' + NAME + '"] ';
const CSS =
  S + '.dc-view { position: relative; height: ' + VIEW_H + 'px; touch-action: none; }' +
  S + '.dc-view canvas { display: block; }' +
  S + '.dc-label { position: absolute; left: 0; top: 0; pointer-events: none; font-size: .78em; color: var(--demo-text-2); white-space: nowrap; }' +
  S + '.dc-label.dc-strong { color: var(--demo-text); font-family: var(--font-mono); }' +
  S + '.dc-legend { display: flex; flex-wrap: wrap; gap: .3rem 1rem; align-items: center; margin: 0 0 .3rem; font-size: .85em; color: var(--demo-text-2); }' +
  S + '.dc-key { display: inline-flex; align-items: center; gap: .4rem; }' +
  S + '.dc-sw { width: 16px; height: 0; border-top: 3px solid; }' +
  S + '.dc-code { font-family: var(--font-mono); font-size: .85em; color: var(--demo-text-2); margin: 0 0 .3rem; }';

// FVector::DotProduct and FVector::CrossProduct (operator| and operator^ in Vector.h).
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b, o) => { o[0] = a[1] * b[2] - a[2] * b[1]; o[1] = a[2] * b[0] - a[0] * b[2]; o[2] = a[0] * b[1] - a[1] * b[0]; return o; };
{ // self-check: CrossProduct(X, Y) = Z, CrossProduct(Up, Forward) = Right
  const o = [0, 0, 0];
  console.assert(cross([1, 0, 0], [0, 1, 0], o)[2] === 1, NAME + ': X ^ Y should be Z');
  console.assert(cross([0, 0, 1], [1, 0, 0], o)[1] === 1, NAME + ': Up ^ Forward should be Right');
}
const fromAngles = (yaw, pitch, len, o) => { o[0] = len * Math.cos(pitch * D) * Math.cos(yaw * D); o[1] = len * Math.cos(pitch * D) * Math.sin(yaw * D); o[2] = len * Math.sin(pitch * D); return o; };
const f2 = (v) => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2);
const f0 = (v) => (Math.abs(v) < 0.5 ? 0 : v).toFixed(0);
const vec = (v, f) => '(' + f(v[0]) + ', ' + f(v[1]) + ', ' + f(v[2]) + ')';

export async function mount(stage, ctx) {
  const THREE = await ctx.three();
  stage.appendChild(h('style', { text: CSS }));
  const col = (n) => new THREE.Color(cssVar(stage, '--demo-' + n));
  const C = { a: col(1), b: col(2), c: col(3), actor: col(4), p: col(5), text2: new THREE.Color(cssVar(stage, '--demo-text-2')) };

  // State. Vectors: yaw, pitch, length. Transform: cm and degrees.
  let mode = 'vec', edit = 'A', editT = 'actor', dirty = true;
  const V = { A: { yaw: 0, pitch: 0, len: 1.5 }, B: { yaw: 60, pitch: 0, len: 1.2 } };
  const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
  const T = { x: -100, y: -50, yaw: 30, scale: 1 };
  const P = [0, 150, 0], L = [0, 0, 0]; // world and local position of the point
  let follow = false;

  // TransformPosition: rotate the scaled local point, then translate. InverseTransformPosition undoes it.
  const toWorld = (l, o) => { const cy = Math.cos(T.yaw * D), sy = Math.sin(T.yaw * D), x = l[0] * T.scale, y = l[1] * T.scale; o[0] = T.x + x * cy - y * sy; o[1] = T.y + x * sy + y * cy; o[2] = l[2] * T.scale; return o; };
  const toLocal = (w, o) => { const cy = Math.cos(T.yaw * D), sy = Math.sin(T.yaw * D), x = w[0] - T.x, y = w[1] - T.y; o[0] = (x * cy + y * sy) / T.scale; o[1] = (-x * sy + y * cy) / T.scale; o[2] = w[2] / T.scale; return o; };
  toLocal(P, L);

  // Controls
  const r1 = row(stage);
  choice(r1, 'Mode', [{ value: 'vec', label: 'Dot and cross' }, { value: 'xf', label: 'Actor transform' }], mode, (m) => setMode(m));
  const vecRow = row(stage), xfRow = row(stage);
  choice(vecRow, 'Edit', [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }], edit, (v) => { edit = v; syncVecSliders(); });
  const sYaw = slider(vecRow, { label: 'Yaw', min: -180, max: 180, value: 0, fmt: (v) => v + '°' }, (v) => { V[edit].yaw = v; dirty = true; });
  const sPitch = slider(vecRow, { label: 'Pitch', min: -80, max: 80, value: 0, fmt: (v) => v + '°' }, (v) => { V[edit].pitch = v; dirty = true; });
  const sLen = slider(vecRow, { label: 'Length', min: 0.2, max: 2, step: 0.05, value: 1.5, fmt: (v) => v.toFixed(2) }, (v) => { V[edit].len = v; dirty = true; });
  const syncVecSliders = () => { sYaw.set(Math.round(V[edit].yaw)); sPitch.set(Math.round(V[edit].pitch)); sLen.set(V[edit].len); };

  choice(xfRow, 'Edit', [{ value: 'actor', label: 'Actor' }, { value: 'point', label: 'Point' }], editT, (v) => { editT = v; syncXfSliders(); });
  const actorBox = xfRow.appendChild(h('span', { class: 'demo-controls', style: 'margin: 0' }));
  const pointBox = xfRow.appendChild(h('span', { class: 'demo-controls', style: 'margin: 0' }));
  const sTx = slider(actorBox, { label: 'X', min: -200, max: 200, step: 10, value: T.x, fmt: (v) => v + ' cm' }, (v) => { T.x = v; actorMoved(); });
  const sTy = slider(actorBox, { label: 'Y', min: -200, max: 200, step: 10, value: T.y, fmt: (v) => v + ' cm' }, (v) => { T.y = v; actorMoved(); });
  const sTyaw = slider(actorBox, { label: 'Yaw', min: -180, max: 180, step: 5, value: T.yaw, fmt: (v) => v + '°' }, (v) => { T.yaw = v; actorMoved(); });
  const sTs = slider(actorBox, { label: 'Scale', min: 0.5, max: 2, step: 0.1, value: T.scale, fmt: (v) => v.toFixed(1) }, (v) => { T.scale = v; actorMoved(); });
  const sPx = slider(pointBox, { label: 'Point X', min: -300, max: 300, step: 10, value: P[0], fmt: (v) => v + ' cm' }, (v) => { P[0] = v; pointMoved(); });
  const sPy = slider(pointBox, { label: 'Point Y', min: -300, max: 300, step: 10, value: P[1], fmt: (v) => v + ' cm' }, (v) => { P[1] = v; pointMoved(); });
  check(xfRow, 'Point moves with actor', follow, (on) => { follow = on; dirty = true; });
  const syncXfSliders = () => { actorBox.style.display = editT === 'actor' ? '' : 'none'; pointBox.style.display = editT === 'point' ? '' : 'none'; sPx.set(Math.round(P[0])); sPy.set(Math.round(P[1])); };
  function actorMoved() { if (follow) { toWorld(L, P); sPx.set(Math.round(P[0])); sPy.set(Math.round(P[1])); } else toLocal(P, L); dirty = true; }
  function pointMoved() { toLocal(P, L); dirty = true; }

  const legend = stage.appendChild(h('div', { class: 'dc-legend' }));
  const outRow = row(stage);
  const outs = [readout(outRow), readout(outRow), readout(outRow), readout(outRow)];
  const codeLine = stage.appendChild(h('div', { class: 'dc-code' }));

  // Renderer
  const wrap = stage.appendChild(h('div', { class: 'dc-view' }));
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  wrap.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(-0.9, 4.2, 4.3); // UE (-0.9, 4.3, 4.2): above the right side, X forward points to screen right
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.target.set(0.3, 0.3, 0);
  controls.enablePan = false; controls.minDistance = 2.5; controls.maxDistance = 14;
  controls.update();
  controls.addEventListener('change', () => { dirty = true; });

  const root = new THREE.Group();
  root.matrixAutoUpdate = false;
  root.matrix.set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1); // UE (x, y, z) -> three (x, z, y)
  scene.add(root);
  const grid = new THREE.GridHelper(6, 12, C.text2, C.text2); // three XZ = UE XY ground
  grid.material.transparent = true; grid.material.opacity = 0.2;
  scene.add(grid);

  const basic = (cl, o) => new THREE.MeshBasicMaterial(o ? { color: cl, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false } : { color: cl });
  const UPY = new THREE.Vector3(0, 1, 0);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 12).translate(0, 0.5, 0);
  const cone = new THREE.ConeGeometry(1, 1, 16).translate(0, 0.5, 0);
  function arrow(color, rad, parent) {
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
    (parent || root).add(g);
    return g;
  }
  const labels = [];
  const label = (text, strong) => { const el = wrap.appendChild(h('span', { class: 'dc-label' + (strong ? ' dc-strong' : ''), text })); const l = { el, p: new THREE.Vector3(), on: true }; labels.push(l); return l; };

  // World axes
  const axisGroup = new THREE.Group(); root.add(axisGroup);
  arrow(C.text2, 0.008, axisGroup).point(2.6, 0, 0); arrow(C.text2, 0.008, axisGroup).point(0, 2.6, 0); arrow(C.text2, 0.008, axisGroup).point(0, 0, 2.2);
  const axL = [label('X forward'), label('Y right'), label('Z up')];
  axL[0].p.set(2.8, 0, 0); axL[1].p.set(0, 2.8, 0); axL[2].p.set(0, 0, 2.35);

  // Vector mode
  const vecGroup = new THREE.Group(); root.add(vecGroup);
  const arrA = arrow(C.a, 0.03, vecGroup), arrB = arrow(C.b, 0.03, vecGroup), arrC = arrow(C.c, 0.03, vecGroup);
  const handleGeo = new THREE.SphereGeometry(0.09, 16, 12), hitGeo = new THREE.SphereGeometry(0.22, 8, 6);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  function handle(color, parent) { const m = new THREE.Mesh(handleGeo, basic(color)); const hit = new THREE.Mesh(hitGeo, hitMat); m.add(hit); parent.add(m); return m; }
  const hA = handle(C.a, vecGroup), hB = handle(C.b, vecGroup);
  // Parallelogram spanned by A and B: its area is |A x B|.
  const quadGeo = new THREE.BufferGeometry();
  const quadPos = new Float32Array(18);
  quadGeo.setAttribute('position', new THREE.BufferAttribute(quadPos, 3));
  vecGroup.add(new THREE.Mesh(quadGeo, basic(C.c, 0.16)));
  // Projection of B onto A (the dot product), dashed.
  const projGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const projLine = new THREE.Line(projGeo, new THREE.LineDashedMaterial({ color: C.text2, dashSize: 0.06, gapSize: 0.05 }));
  vecGroup.add(projLine);
  const labA = label('A', true), labB = label('B', true), labC = label('A × B', true);

  // Transform mode
  const xfGroup = new THREE.Group(); root.add(xfGroup);
  const actor = new THREE.Group(); xfGroup.add(actor);
  const localGrid = [];
  for (let i = -2; i <= 2; i++) localGrid.push(-2, i, 0, 2, i, 0, i, -2, 0, i, 2, 0);
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(localGrid, 3));
  actor.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: C.actor, transparent: true, opacity: 0.35 })));
  arrow(C.actor, 0.03, actor).point(1, 0, 0); arrow(C.actor, 0.03, actor).point(0, 1, 0);
  actor.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3).translate(0, 0, 0.15), new THREE.MeshBasicMaterial({ color: C.actor, transparent: true, opacity: 0.5 })));
  const hP = handle(C.p, xfGroup);
  const decoGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]);
  const deco = new THREE.LineSegments(decoGeo, new THREE.LineDashedMaterial({ color: C.p, dashSize: 0.06, gapSize: 0.05 }));
  xfGroup.add(deco);
  const labActorX = label('local X'), labActorY = label('local Y'), labP = label('Point', true);

  function key(n, text) { return h('span', { class: 'dc-key' }, h('span', { class: 'dc-sw', style: 'border-color: var(--demo-' + n + ')' }), h('span', { text })); }
  function setMode(m) {
    mode = m;
    vecRow.style.display = m === 'vec' ? '' : 'none';
    xfRow.style.display = m === 'xf' ? '' : 'none';
    vecGroup.visible = m === 'vec'; xfGroup.visible = m === 'xf';
    for (const l of [labA, labB, labC]) l.on = m === 'vec';
    for (const l of [labActorX, labActorY, labP]) l.on = m === 'xf';
    legend.replaceChildren(...(m === 'vec'
      ? [key(1, 'A'), key(2, 'B'), key(3, 'CrossProduct(A, B), area = |A × B|')]
      : [key(4, 'Actor and its local axes, 1 cell = 100 cm local'), key(5, 'Point')]));
    if (m === 'xf') syncXfSliders();
    dirty = true;
  }

  // Dragging tips on a horizontal plane at the tip's height. OrbitControls is off during a drag.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hitPt = new THREE.Vector3(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let drag = null;
  const el = renderer.domElement;
  const setNdc = (e) => { const r = el.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera); };
  el.addEventListener('pointerdown', (e) => {
    setNdc(e);
    const targets = mode === 'vec' ? [hA, hB] : [hP];
    const hits = ray.intersectObjects(targets, true);
    if (!hits.length) return;
    let o = hits[0].object; while (!targets.includes(o)) o = o.parent;
    drag = o === hA ? 'A' : o === hB ? 'B' : 'P';
    const zUE = drag === 'P' ? 0 : (drag === 'A' ? a : b)[2];
    plane.constant = -zUE; // three y = UE z
    controls.enabled = false;
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capturable pointer */ }
    e.preventDefault(); e.stopImmediatePropagation();
  }, { capture: true });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    setNdc(e);
    if (!ray.ray.intersectPlane(plane, hitPt)) return;
    const x = hitPt.x, y = hitPt.z, z = -plane.constant; // three -> UE
    if (drag === 'P') {
      P[0] = Math.max(-300, Math.min(300, Math.round(x / CM / 10) * 10)); P[1] = Math.max(-300, Math.min(300, Math.round(y / CM / 10) * 10));
      if (follow) { follow = false; xfRow.querySelector('input[type=checkbox]').checked = false; }
      editT = 'point'; xfRow.querySelector('select').value = 'point'; syncXfSliders(); pointMoved();
    } else {
      const len = Math.min(2, Math.max(0.2, Math.hypot(x, y, z)));
      const v = V[drag];
      v.yaw = Math.round(Math.atan2(y, x) / D); v.pitch = Math.max(-80, Math.min(80, Math.round(Math.asin(Math.max(-1, Math.min(1, z / len))) / D))); v.len = Math.round(len * 20) / 20;
      if (edit !== drag) { edit = drag; vecRow.querySelector('select').value = drag; }
      syncVecSliders();
    }
    dirty = true;
  });
  const endDrag = () => { if (drag) { drag = null; controls.enabled = true; } };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);

  function updateVec() {
    fromAngles(V.A.yaw, V.A.pitch, V.A.len, a); fromAngles(V.B.yaw, V.B.pitch, V.B.len, b); cross(a, b, c);
    arrA.point(a[0], a[1], a[2]); arrB.point(b[0], b[1], b[2]); arrC.point(c[0], c[1], c[2]);
    hA.position.set(a[0], a[1], a[2]); hB.position.set(b[0], b[1], b[2]);
    quadPos.set([0, 0, 0, a[0], a[1], a[2], a[0] + b[0], a[1] + b[1], a[2] + b[2], 0, 0, 0, a[0] + b[0], a[1] + b[1], a[2] + b[2], b[0], b[1], b[2]]);
    quadGeo.attributes.position.needsUpdate = true; quadGeo.computeBoundingSphere();
    const d = dot(a, b), la = Math.hypot(a[0], a[1], a[2]), lb = Math.hypot(b[0], b[1], b[2]);
    const k = d / (la * la);
    const pp = projGeo.attributes.position;
    pp.setXYZ(0, b[0], b[1], b[2]); pp.setXYZ(1, a[0] * k, a[1] * k, a[2] * k); pp.needsUpdate = true;
    projLine.computeLineDistances();
    labA.p.set(a[0], a[1], a[2]).multiplyScalar(1.12); labB.p.set(b[0], b[1], b[2]).multiplyScalar(1.12);
    labC.p.set(c[0], c[1], c[2]).multiplyScalar(1.08); labC.on = Math.hypot(c[0], c[1], c[2]) > 0.05;
    const ang = Math.acos(Math.max(-1, Math.min(1, d / (la * lb)))) / D;
    outs[0].set('DotProduct(A, B) = ' + f2(d));
    outs[1].set('angle ' + ang.toFixed(1) + '°');
    outs[2].set('|CrossProduct(A, B)| = ' + f2(Math.hypot(c[0], c[1], c[2])));
    outs[3].set('CrossProduct(A, B) = ' + vec(c, f2));
    codeLine.textContent = c[2] > 0.005 ? 'Cross.Z > 0: B is to the right of A, seen from above' : c[2] < -0.005 ? 'Cross.Z < 0: B is to the left of A, seen from above' : 'Cross.Z = 0: B is in line with A, seen from above';
  }
  function updateXf() {
    if (follow) toWorld(L, P);
    actor.position.set(T.x * CM, T.y * CM, 0);
    actor.rotation.set(0, 0, T.yaw * D); // UE yaw turns X toward Y
    actor.scale.setScalar(T.scale);
    hP.position.set(P[0] * CM, P[1] * CM, P[2] * CM);
    // Dashed lines from the point to the actor's local X and Y axes: the local coordinates.
    const ex = [0, 0, 0], ey = [0, 0, 0];
    toWorld([L[0], 0, 0], ex); toWorld([0, L[1], 0], ey);
    const dp = decoGeo.attributes.position;
    dp.setXYZ(0, P[0] * CM, P[1] * CM, 0); dp.setXYZ(1, ex[0] * CM, ex[1] * CM, 0);
    dp.setXYZ(2, P[0] * CM, P[1] * CM, 0); dp.setXYZ(3, ey[0] * CM, ey[1] * CM, 0);
    dp.needsUpdate = true; deco.computeLineDistances(); decoGeo.computeBoundingSphere();
    const ax = [0, 0, 0]; toWorld([1 / CM * 1.15, 0, 0], ax); labActorX.p.set(ax[0] * CM, ax[1] * CM, 0);
    toWorld([0, 1 / CM * 1.15, 0], ax); labActorY.p.set(ax[0] * CM, ax[1] * CM, 0);
    labP.p.set(P[0] * CM, P[1] * CM, 0.22);
    outs[0].set('World ' + vec(P, f0));
    outs[1].set('Local ' + vec(L, f0));
    outs[2].set(''); outs[3].set('');
    codeLine.textContent = follow ? 'World = T.TransformPosition(Local), Local stays fixed' : 'Local = T.InverseTransformPosition(World), World stays fixed';
  }

  const proj = new THREE.Vector3();
  let W = 1;
  function render() {
    if (mode === 'vec') updateVec(); else updateXf();
    renderer.render(scene, camera);
    for (const l of labels) {
      if (!l.on) { l.el.style.display = 'none'; continue; }
      proj.set(l.p.x, l.p.z, l.p.y).project(camera); // UE -> three
      if (proj.z > 1) { l.el.style.display = 'none'; continue; }
      l.el.style.display = '';
      const hw = l.el.offsetWidth / 2, x = Math.min(Math.max((proj.x * 0.5 + 0.5) * W, hw + 2), W - hw - 2);
      const y = Math.min(Math.max((-proj.y * 0.5 + 0.5) * VIEW_H - 9, 0), VIEW_H - 18);
      l.el.style.transform = 'translate(' + (x - hw).toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
    }
  }
  const ro = new ResizeObserver(() => {
    W = Math.max(1, wrap.clientWidth);
    renderer.setSize(W, VIEW_H);
    camera.aspect = W / VIEW_H;
    camera.fov = 2 * Math.atan(Math.tan(21 * D) * Math.max(1, 1.2 / camera.aspect)) / D;
    camera.updateProjectionMatrix();
    dirty = true;
  });
  ro.observe(wrap);
  const loop = rafLoop(() => { if (dirty) { dirty = false; render(); } });
  setMode('vec'); syncVecSliders(); render(); loop.start();
  return {
    pause() { loop.stop(); },
    resume() { dirty = true; loop.start(); },
    destroy() { loop.stop(); ro.disconnect(); controls.dispose(); renderer.dispose(); },
  };
}