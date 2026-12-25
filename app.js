import * as THREE from './three.module.min.js';

const $ = (s) => document.querySelector(s);
const state = { rotY: 0.15, rotX: 0.0, dist: 2.35, target: new THREE.Vector3(0, 0.52, 0), drag: false, px: 0, py: 0 };

function b64buf(s) {
  const bin = atob(String(s || ''));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}

function decodeMesh(m) {
  const p16 = new Int16Array(b64buf(m.pos)), u16 = new Uint16Array(b64buf(m.uv));
  const tri = m.i32 ? new Uint32Array(b64buf(m.tri)) : new Uint16Array(b64buf(m.tri));
  const pos = new Float32Array(m.n * 3), uv = new Float32Array(m.n * 2);
  const k = 16666.67 / 16384 / m.q;
  for (let i = 0; i < m.n; i++) {
    pos[i * 3] = -p16[i * 3] * k; pos[i * 3 + 1] = p16[i * 3 + 1] * k; pos[i * 3 + 2] = p16[i * 3 + 2] * k;
    uv[i * 2] = u16[i * 2] / 65535; uv[i * 2 + 1] = 1 - u16[i * 2 + 1] / 65535;
  }
  for (let i = 0; i + 2 < tri.length; i += 3) { const t = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = t; }
  return { n: m.n, pos, uv, tri };
}

// ---------- skeleton (identical maths to studio outfit3d.js) ----------
function qmat(q, t, s) {
  const [x, y, z, w] = q;
  const m = new THREE.Matrix4().set(
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0,
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0,
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1);
  if (s) m.scale(new THREE.Vector3(s[0], s[1], s[2]));
  m.setPosition(t[0], t[1], t[2]);
  return m;
}

function buildRig(sk) {
  const B = sk.bones;
  const W = B.map(() => new THREE.Matrix4());
  const poses = B.map((b) => { const p = new THREE.Matrix4(); p.compose(new THREE.Vector3(...b.t), new THREE.Quaternion(...b.q), new THREE.Vector3(...(b.s || [1, 1, 1]))); return p; });
  const world = B.map(() => new THREE.Matrix4());
  for (let i = 0; i < B.length; i++) {
    if (B[i].p >= 0) world[i].multiplyMatrices(world[B[i].p], poses[i]);
    else world[i].copy(poses[i]);
  }
  const bones = B.map((b) => {
    const o = new THREE.Bone(); o.name = b.n; o.matrixAutoUpdate = false; o.matrix.copy(world[bonesIdx(B, b.n)]);
    return o;
  });
  return { B, bones, world };
}
function bonesIdx(B, n) { return B.findIndex((b) => b.n === n); }

async function main() {
  const [base, skin, origBase, origSkin, skel, idleRaw, fistRaw] = await Promise.all([
    fetch('./shirou_todoroki_base.json').then((r) => r.json()),
    fetch('./shirou_todoroki_skin.json').then((r) => r.json()),
    fetch('./shirou_original_base.json').then((r) => r.json()),
    fetch('./shirou_original_skin.json').then((r) => r.json()),
    fetch('./skel_male.json').then((r) => r.json()),
    fetch('./idle_male.json').then((r) => r.json()),
    fetch('./fist_male.json').then((r) => r.json()),
  ]);

  const canvas = $('#c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1016);

  const cam = new THREE.PerspectiveCamera(32, 1, 0.05, 100);

  // lights
  const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x2a2f3a, 1.25); scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(1.4, 2.6, 2.2); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = -1; key.shadow.camera.right = 1;
  key.shadow.camera.top = 1.6; key.shadow.camera.bottom = -0.2; scene.add(key);
  const rim = new THREE.DirectionalLight(0x6ea8ff, 1.4); rim.position.set(-2, 1.5, -2.4); scene.add(rim);
  const fill = new THREE.DirectionalLight(0xffd9c0, 0.7); fill.position.set(-1.6, 0.8, 1.8); scene.add(fill);

  // floor
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.5, 64), new THREE.MeshStandardMaterial({ color: 0x1b2130, roughness: 0.95, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.004; floor.receiveShadow = true; scene.add(floor);
  const grid = new THREE.GridHelper(3, 30, 0x2f3b52, 0x1a2131); grid.position.y = -0.003; scene.add(grid);

  // ---- rig ----
  const B = skel.bones;
  const world = B.map(() => new THREE.Matrix4());
  const local = B.map((b) => new THREE.Matrix4().compose(new THREE.Vector3(...b.t), new THREE.Quaternion(...b.q), new THREE.Vector3(...(b.s || [1, 1, 1]))));
  for (let i = 0; i < B.length; i++) {
    if (B[i].p >= 0) world[i].multiplyMatrices(world[B[i].p], local[i]); else world[i].copy(local[i]);
  }
  const flip = new THREE.Group(); flip.scale.x = -1; scene.add(flip);
  const bones = B.map((b, i) => {
    const o = new THREE.Bone(); o.name = b.n; o.matrixAutoUpdate = false; o.matrix.copy(world[i]); flip.add(o); return o;
  });
  const skeleton = new THREE.Skeleton(bones, B.map((b) => new THREE.Matrix4().fromArray(b.ib)));
  const idxOf = new Map(B.map((b, i) => [b.n, i]));
  const CBIND = new THREE.Matrix4().set(-1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);

  // ---- textures / meshes ----
  const texCache = new Map();
  async function texOf(uri) {
    if (!uri) console.error('texOf(undefined) from', new Error().stack);
    if (!texCache.has(uri)) {
      const img = new Image(); img.src = uri;
      try { await img.decode(); } catch (e) { console.error('tex decode fail', String(uri).slice(0, 60), img.width, img.height); throw e; }
      const t = new THREE.Texture(img); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true;
      texCache.set(uri, t);
    }
    return texCache.get(uri);
  }

  const model = new THREE.Group(); flip.add(model);

  async function buildChar(base, skin) {
    const grp = new THREE.Group();
    for (const [fam, list] of Object.entries(base.fams)) {
      for (const p of list) {
        const geo0 = decodeMesh(p.mesh);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(geo0.pos, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(geo0.uv, 2));
        g.setIndex(new THREE.BufferAttribute(geo0.tri, 1));
        g.computeVertexNormals();
        const mat = (typeof p.tex !== 'number' || !base.tex[p.tex])
          ? new THREE.MeshStandardMaterial({ color: 0xc89a7c, roughness: 0.85, metalness: 0, side: THREE.DoubleSide })
          : new THREE.MeshStandardMaterial({ map: await texOf(base.tex[p.tex]), roughness: 0.8, metalness: 0.02, side: THREE.DoubleSide });
        const rec = skin.sk[p.mesh.src];
        const skIdx = new Uint16Array(geo0.n * 4), skW = new Float32Array(geo0.n * 4);
        if (rec && rec.n === geo0.n) {
          const bi = new Uint8Array(b64buf(rec.bi)), bw = new Uint8Array(b64buf(rec.bw));
          const mapn = skin.names.map((n) => idxOf.get(n) ?? 0);
          for (let i = 0; i < skIdx.length; i++) { skIdx[i] = mapn[bi[i]]; skW[i] = bw[i] / 255; }
        }
        g.setAttribute('skinIndex', new THREE.BufferAttribute(skIdx, 4));
        g.setAttribute('skinWeight', new THREE.BufferAttribute(skW, 4));
        const mesh = new THREE.SkinnedMesh(g, mat);
        mesh.bind(skeleton, CBIND);
        mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
        mesh.userData.family = fam; mesh.userData.src = p.mesh.src;
        grp.add(mesh);
      }
    }
    model.add(grp);
    return grp;
  }

  const gTodo = await buildChar(base, skin);
  const gOrig = await buildChar(origBase, origSkin);
  gOrig.visible = false;
  let useOrig = false;

  // ---- clips (same sampling as studio outfit3d.js) ----
  function prepClip(c) {
    if (!c || !Array.isArray(c.tracks) || !c.tracks.length) return null;
    const tr = {};
    for (const t of c.tracks) {
      const o = {};
      if (t.q) o.q = new Int16Array(b64buf(t.q)); else if (t.qc) o.qc = t.qc;
      if (t.t) o.t = new Float32Array(b64buf(t.t)); else if (t.tc) o.tc = t.tc;
      if (t.s) o.s = new Float32Array(b64buf(t.s)); else if (t.sc) o.sc = t.sc;
      tr[t.n] = o;
    }
    return { name: c.name, len: Math.max(1 / 30, +c.len || 0), fps: +c.fps || 30, nf: Math.max(1, +c.nf || 1), loop: !!c.loop, tr };
  }
  const idle = prepClip(idleRaw.idle);
  const attack = prepClip(fistRaw.attack);

  const Lm = new THREE.Matrix4(), Vp = new THREE.Vector3(), Qr = new THREE.Quaternion(), Vs = new THREE.Vector3();
  const LA = new Float32Array(10);
  function sample(clip, t, b, o) {
    o[0] = b.q[0]; o[1] = b.q[1]; o[2] = b.q[2]; o[3] = b.q[3]; o[4] = b.t[0]; o[5] = b.t[1]; o[6] = b.t[2];
    if (b.s) { o[7] = b.s[0]; o[8] = b.s[1]; o[9] = b.s[2]; } else o[7] = o[8] = o[9] = 1;
    const k = clip && clip.tr[b.n];
    if (!k) return o;
    const f = Math.max(0, Math.min(clip.nf - 1, t * clip.fps)), f0 = Math.floor(f), f1 = Math.min(clip.nf - 1, f0 + 1), w = f - f0;
    if (k.q) {
      const a = k.q, i0 = f0 * 4, i1 = f1 * 4;
      let qx = a[i0] * (1 - w) + a[i1] * w, qy = a[i0 + 1] * (1 - w) + a[i1 + 1] * w, qz = a[i0 + 2] * (1 - w) + a[i1 + 2] * w, qw = a[i0 + 3] * (1 - w) + a[i1 + 3] * w;
      const n = Math.hypot(qx, qy, qz, qw) || 1; o[0] = qx / n; o[1] = qy / n; o[2] = qz / n; o[3] = qw / n;
    } else if (k.qc) { o[0] = k.qc[0]; o[1] = k.qc[1]; o[2] = k.qc[2]; o[3] = k.qc[3]; }
    if (k.t) { const a = k.t, i0 = f0 * 3, i1 = f1 * 3; for (let j = 0; j < 3; j++) o[4 + j] = a[i0 + j] * (1 - w) + a[i1 + j] * w; }
    else if (k.tc) { o[4] = k.tc[0]; o[5] = k.tc[1]; o[6] = k.tc[2]; }
    if (k.s) { const a = k.s, i0 = f0 * 3, i1 = f1 * 3; for (let j = 0; j < 3; j++) o[7 + j] = a[i0 + j] * (1 - w) + a[i1 + j] * w; }
    else if (k.sc) { o[7] = k.sc[0]; o[8] = k.sc[1]; o[9] = k.sc[2]; }
    return o;
  }
  function pose(clip, t) {
    for (let i = 0; i < B.length; i++) {
      const b = B[i];
      sample(clip, t, b, LA);
      Lm.compose(Vp.set(LA[4], LA[5], LA[6]), Qr.set(LA[0], LA[1], LA[2], LA[3]), Vs.set(LA[7], LA[8], LA[9]));
      if (b.p >= 0) world[i].multiplyMatrices(world[b.p], Lm); else world[i].copy(Lm);
      bones[i].matrix.copy(world[i]); bones[i].matrixWorldNeedsUpdate = true;
    }
    skeleton.update();
  }

  let animOn = false, animT = 0, atkOn = false;
  pose(null, 0);

  // ---- interaction ----
  window.addEventListener('resize', resize);
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
  }
  canvas.addEventListener('pointerdown', (e) => { state.drag = true; state.px = e.clientX; state.py = e.clientY; });
  window.addEventListener('pointerup', () => { state.drag = false; });
  window.addEventListener('pointermove', (e) => {
    if (!state.drag) return;
    state.rotY -= (e.clientX - state.px) * 0.008;
    state.rotX = Math.max(-0.9, Math.min(0.9, state.rotX + (e.clientY - state.py) * 0.005));
    state.px = e.clientX; state.py = e.clientY;
  });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); state.dist = Math.max(0.7, Math.min(4.5, state.dist * (1 + Math.sign(e.deltaY) * 0.08))); }, { passive: false });

  // touch pinch
  let pinch = 0;
  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      if (pinch) state.dist = Math.max(0.7, Math.min(4.5, state.dist * pinch / d));
      pinch = d; e.preventDefault();
    }
  }, { passive: false });
  canvas.addEventListener('touchend', () => { pinch = 0; });

  $('#btnChar').onclick = () => {
    useOrig = !useOrig; gTodo.visible = !useOrig; gOrig.visible = useOrig;
    $('#btnChar').textContent = useOrig ? '模型：SHIROU 原版' : '模型：TODOROKI';
  };
  $('#btnIdle').onclick = () => {
    animOn = !animOn; atkOn = false; animT = 0;
    if (!animOn) pose(null, 0);
    $('#btnIdle').textContent = animOn ? 'Idle: ON' : 'Idle: OFF';
    $('#btnAtk').textContent = 'Punch: OFF';
  };
  $('#btnAtk').onclick = () => {
    atkOn = !atkOn; animOn = false; animT = 0;
    if (!atkOn) pose(null, 0);
    $('#btnAtk').textContent = atkOn ? 'Punch: ON' : 'Punch: OFF';
    $('#btnIdle').textContent = 'Idle: OFF';
  };
  $('#btnFront').onclick = () => { state.rotY = 0.0; state.rotX = 0; state.dist = 2.2; };
  $('#btnSide').onclick = () => { state.rotY = Math.PI / 2; state.rotX = 0; state.dist = 2.2; };
  $('#btnBack').onclick = () => { state.rotY = Math.PI; state.rotX = 0; state.dist = 2.2; };
  $('#btnFace').onclick = () => { state.rotY = 0.0; state.rotX = -0.05; state.dist = 0.75; state.target.set(0, 0.86, 0); };
  $('#btnReset').onclick = () => { state.rotY = 0.15; state.rotX = 0; state.dist = 2.35; state.target.set(0, 0.52, 0); };

  let last = 0;
  function frame(now) {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
    if (atkOn && attack) { animT = (animT + dt) % attack.len; pose(attack, animT); }
    else if (animOn && idle) { animT = (animT + dt) % idle.len; pose(idle, animT); }
    const r = state.dist, ty = state.target.y;
    cam.position.set(Math.sin(state.rotY) * Math.cos(state.rotX) * r, ty + Math.sin(state.rotX) * r + 0.06, Math.cos(state.rotY) * Math.cos(state.rotX) * r);
    cam.lookAt(state.target);
    renderer.render(scene, cam);
    requestAnimationFrame(frame);
  }
  resize();
  requestAnimationFrame(frame);
  window.__state = state; window.__ready = true; window.__model = model; window.__flip = flip; window.__THREE = THREE;
}

main().catch((e) => { document.body.innerHTML = '<pre style="color:#f88;padding:20px">' + e.stack + '</pre>'; console.error(e); });
