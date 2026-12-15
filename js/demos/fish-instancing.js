// One Mesh per fish against one InstancedMesh for the whole school, with live draw call counts.
import { h, row, slider, button, choice, readout, cssVar, rafLoop } from './ui.js';

const MAX = 10000;
const MAX_MESHES = 2000; // separate meshes past this make the page stutter on mid-range laptops

const css = `
figure.demo[data-demo="fish-instancing"] .fi-view { position: relative; height: 340px; border-radius: 6px; overflow: hidden; touch-action: none; }
figure.demo[data-demo="fish-instancing"] .fi-view canvas { display: block; }
figure.demo[data-demo="fish-instancing"] .fi-note { margin: .4rem 0 0; color: var(--demo-text-2); font-size: .85em; min-height: 1.3em; }
figure.demo[data-demo="fish-instancing"] .demo-readout { min-width: 9.5em; }
`;

export async function mount(stage, ctx) {
  const THREE = await ctx.three();
  stage.appendChild(h('style', { text: css }));

  // Fish state as structure of arrays, updated in one loop.
  const px = new Float32Array(MAX), py = new Float32Array(MAX), pz = new Float32Array(MAX);
  const vx = new Float32Array(MAX), vy = new Float32Array(MAX), vz = new Float32Array(MAX);
  const ring = new Float32Array(MAX), phase = new Float32Array(MAX), speed = new Float32Array(MAX);
  let seed = 7919;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < MAX; i++) {
    const r = 1.4 + rnd() * 2.6, a = rnd() * Math.PI * 2;
    ring[i] = r; phase[i] = rnd() * Math.PI * 2; speed[i] = 0.8 + rnd() * 0.6;
    px[i] = Math.cos(a) * r; pz[i] = Math.sin(a) * r; py[i] = (rnd() - 0.5) * 2.2;
    vx[i] = -Math.sin(a) * speed[i]; vz[i] = Math.cos(a) * speed[i]; vy[i] = 0;
  }

  const state = { mode: 'mesh', count: 1000, t: 0 };

  const controls = row(stage);
  const modeSel = choice(controls, 'Draw', [
    { value: 'mesh', label: 'one Mesh per fish' },
    { value: 'inst', label: 'one InstancedMesh' },
  ], state.mode, (v) => { state.mode = v; applyCount(); });
  const countSl = slider(controls, { label: 'Fish', min: 100, max: MAX, step: 100, value: state.count, fmt: (v) => v.toLocaleString('en-US') }, (v) => { state.count = v; applyCount(); });
  const playBtn = button(controls, 'Pause', () => (loop.running ? stopPlay() : startPlay()));

  const reads = row(stage);
  const rCalls = readout(reads, 'draw calls');
  const rTris = readout(reads, 'triangles');
  const rFrame = readout(reads, 'frame');
  const rCpu = readout(reads, 'CPU');

  const view = stage.appendChild(h('div', { class: 'fi-view' }));
  const note = stage.appendChild(h('p', { class: 'fi-note' }));

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  view.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 2, 0.1, 100);
  const orbit = new THREE.OrbitControls(camera, renderer.domElement);
  orbit.target.set(0, -0.5, 0);
  orbit.enableDamping = true;
  orbit.addEventListener('change', () => { if (!loop.running) draw(); });

  scene.add(new THREE.HemisphereLight(0xffffff, 0x303030, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 6, 4);
  scene.add(sun);

  // A three-sided cone: 6 triangles per fish, nose along +Z.
  const geo = new THREE.ConeGeometry(0.07, 0.3, 3, 1);
  geo.rotateX(Math.PI / 2);
  const triPerFish = geo.index.count / 3;
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(cssVar(stage, '--demo-1') || '#338ced') });

  const group = new THREE.Group(); // its matrix update forces the child meshes to refresh matrixWorld
  scene.add(group);
  const meshes = [];
  const inst = new THREE.InstancedMesh(geo, mat, MAX);
  inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  inst.frustumCulled = false;
  scene.add(inst);

  function applyCount() {
    const n = state.mode === 'mesh' ? Math.min(state.count, MAX_MESHES) : state.count;
    while (meshes.length < n && state.mode === 'mesh') {
      const m = new THREE.Mesh(geo, mat);
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      meshes.push(m);
    }
    group.clear();
    if (state.mode === 'mesh') for (let i = 0; i < n; i++) group.add(meshes[i]);
    inst.visible = state.mode === 'inst';
    inst.count = state.mode === 'inst' ? n : 0;
    state.n = n;
    note.textContent = state.mode === 'mesh' && state.count > MAX_MESHES
      ? 'One Mesh per fish is capped at ' + MAX_MESHES.toLocaleString('en-US') + ' fish so the page stays usable. The instanced mode draws all ' + state.count.toLocaleString('en-US') + '.'
      : state.mode === 'mesh' ? 'Every fish is its own object and its own draw call.' : 'Every fish is one instance: one matrix in a shared buffer, one draw call for the school.';
    writeMatrices();
    if (!loop.running) draw();
  }

  function step(dt) {
    state.t += dt;
    const t = state.t, n = state.n, k = Math.min(1, dt * 2.5);
    for (let i = 0; i < n; i++) {
      const x = px[i], z = pz[i];
      const r = Math.sqrt(x * x + z * z) || 1e-4;
      const s = speed[i];
      // Swirl around the Y axis, pulled back to the fish's own ring, with a slow vertical wave.
      const pull = (ring[i] - r) * 0.8;
      const dx = (-z / r) * s + (x / r) * pull;
      const dz = (x / r) * s + (z / r) * pull;
      const dy = Math.sin(t * 0.9 + phase[i]) * 0.35 - py[i] * 0.3;
      vx[i] += (dx - vx[i]) * k; vy[i] += (dy - vy[i]) * k; vz[i] += (dz - vz[i]) * k;
      px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
    }
    writeMatrices();
  }

  // Column-major basis from the velocity: x right, y up, z forward.
  function writeMatrix(e, o, i) {
    let fx = vx[i], fy = vy[i], fz = vz[i];
    const fl = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    let rx = fz, rz = -fx; // cross((0,1,0), f)
    const rl = Math.sqrt(rx * rx + rz * rz) || 1;
    rx /= rl; rz /= rl;
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    e[o] = rx; e[o + 1] = 0; e[o + 2] = rz; e[o + 3] = 0;
    e[o + 4] = ux; e[o + 5] = uy; e[o + 6] = uz; e[o + 7] = 0;
    e[o + 8] = fx; e[o + 9] = fy; e[o + 10] = fz; e[o + 11] = 0;
    e[o + 12] = px[i]; e[o + 13] = py[i]; e[o + 14] = pz[i]; e[o + 15] = 1;
  }

  function writeMatrices() {
    const n = state.n;
    if (state.mode === 'inst') {
      const e = inst.instanceMatrix.array;
      for (let i = 0; i < n; i++) writeMatrix(e, i * 16, i);
      inst.instanceMatrix.needsUpdate = true;
    } else {
      for (let i = 0; i < n; i++) writeMatrix(meshes[i].matrix.elements, 0, i);
    }
  }

  let frameMs = 0, cpuMs = 0, shown = 0;
  function draw() {
    renderer.render(scene, camera);
    const info = renderer.info.render;
    rCalls.set(info.calls.toLocaleString('en-US'));
    rTris.set(info.triangles.toLocaleString('en-US'));
  }

  const loop = rafLoop((dt) => {
    const t0 = performance.now();
    if (dt > 0) step(dt);
    orbit.update();
    draw();
    const cpu = performance.now() - t0;
    if (dt > 0) {
      frameMs = frameMs ? frameMs + (dt * 1000 - frameMs) * 0.05 : dt * 1000;
      cpuMs = cpuMs ? cpuMs + (cpu - cpuMs) * 0.05 : cpu;
    }
    if (t0 - shown > 250) {
      shown = t0;
      rFrame.set(frameMs.toFixed(1) + ' ms');
      rCpu.set(cpuMs.toFixed(1) + ' ms');
    }
  });

  let wantPlay = !ctx.reducedMotion, visible = true;
  function startPlay() { wantPlay = true; playBtn.textContent = 'Pause'; if (visible) loop.start(); }
  function stopPlay() { wantPlay = false; playBtn.textContent = 'Play'; loop.stop(); }

  const resize = () => {
    const w = Math.max(1, view.clientWidth), hgt = view.clientHeight;
    renderer.setSize(w, hgt, true);
    camera.aspect = w / hgt;
    const narrow = w / hgt < 1.4, d = narrow ? 8.6 : 9;
    camera.fov = narrow ? 60 : 45;
    camera.position.set(0, d * 0.5, d * 0.866);
    camera.lookAt(orbit.target);
    camera.updateProjectionMatrix();
    if (!loop.running) draw();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(view);

  state.n = 0;
  applyCount();
  resize();
  if (wantPlay) loop.start();
  else { playBtn.textContent = 'Play'; rFrame.set('paused'); rCpu.set('paused'); }

  return {
    pause() { visible = false; loop.stop(); },
    resume() { visible = true; if (wantPlay) loop.start(); },
    destroy() {
      loop.stop(); ro.disconnect(); orbit.dispose();
      geo.dispose(); mat.dispose(); inst.dispose(); renderer.dispose();
    },
  };
}