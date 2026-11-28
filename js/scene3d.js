// The 3D view, in the look of SphereRunner: a white road floating in light grey fog, solid black
// blocks, nothing else. The camera follows just behind the cat as it runs into the screen.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LANES, LANE_W, laneX, BLOCK, BLOCK_D, GAP_LEN, HOLE_LEN, courseEnd } from './world.js';

const BG = 0xeaeaea, FOG = 0xc5c5c6, ROAD = 0xffffff, ROAD_SIDE = 0xb9b9bb, INK = 0x141414, TEAL = 0x3e8c9a;
const ROAD_W = LANES * LANE_W + 0.9;
const CAT_SIZE = 0.95; // metres, nose to tail

export class View3D {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BG);
    this.scene.fog = new THREE.FogExp2(FOG, 0.028);

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
    this.camera.position.set(0, 3, 5.4);
    this.camLook = new THREE.Vector3(0, 0.8, -6);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xcfcfd2, 2.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(2.5, 10, 5);
    sun.target.position.set(0, 0, -4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 14, bottom: -8, near: 1, far: 30 });
    sun.shadow.bias = -0.0008;
    this.scene.add(sun, sun.target);

    // shared pieces
    this.mat = {
      road: [ROAD_SIDE, ROAD_SIDE, ROAD, ROAD_SIDE, 0xa9a9ab, ROAD_SIDE].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 })),
      block: new THREE.MeshStandardMaterial({ color: INK, roughness: 0.55 }),
      dash: new THREE.MeshBasicMaterial({ color: 0xdcdcde }),
      teal: new THREE.MeshStandardMaterial({ color: TEAL, roughness: 0.4 }),
      ring: new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.0, depthWrite: false }),
      puff: new THREE.MeshBasicMaterial({ color: 0xd5d5d8 }),
      fish: new THREE.MeshStandardMaterial({ color: 0x2fb3c4, emissive: 0x2fb3c4, emissiveIntensity: 0.55, roughness: 0.3 }),
      spark: new THREE.MeshBasicMaterial({ color: TEAL }),
    };
    this.geo = {
      low: new THREE.BoxGeometry(BLOCK.low.w, BLOCK.low.h, BLOCK_D),
      tall: new THREE.BoxGeometry(BLOCK.tall.w, BLOCK.tall.h, BLOCK_D),
      dash: new THREE.PlaneGeometry(0.07, 1.4).rotateX(-Math.PI / 2),
      puff: new THREE.BoxGeometry(0.09, 0.09, 0.09),
      // a little low-poly fish, side on to the camera: a squashed body and a tail fin
      fish: mergeGeometries([
        new THREE.SphereGeometry(0.3, 8, 6).scale(1.35, 0.8, 0.45),
        new THREE.ConeGeometry(0.22, 0.32, 4).rotateZ(Math.PI / 2).translate(0.5, 0, 0),
      ].map((g) => g.toNonIndexed())),
    };
    this.fishMeshes = new Map();

    this.world = new THREE.Group();
    this.scene.add(this.world);

    // the cat (a stand-in box until the model has loaded)
    this.catRoot = new THREE.Group();
    this.scene.add(this.catRoot);
    this.stand = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, CAT_SIZE), this.mat.block);
    this.stand.position.y = 0.25; this.stand.castShadow = true;
    this.catRoot.add(this.stand);
    // a teal ring under the cat while it runs on its own: it's thinking for itself
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.56, 40).rotateX(-Math.PI / 2), this.mat.ring);
    this.ring.position.y = 0.012;
    this.scene.add(this.ring);

    this.puffs = [];
    this.anim = null;
    this.lastY = 0;
    this.lean = 0;
    this.lastX = 0;
    this.loadCat();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  loadCat() {
    new GLTFLoader().load('assets/cat.glb', (gltf) => {
      const model = gltf.scene;
      model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
      // scale to size and stand it on the road, facing away from the camera
      // (measured on the posed skeleton: the mesh alone is stored a hundred times too small)
      model.rotation.y = Math.PI;
      const measure = () => { model.updateMatrixWorld(true); return new THREE.Box3().setFromObject(model, true); };
      const box = measure();
      const size = box.getSize(new THREE.Vector3());
      const k = CAT_SIZE / Math.max(size.x, size.z);
      model.scale.multiplyScalar(k);
      const box2 = measure();
      this.debugSize = { raw: size.toArray().map((v) => +v.toFixed(4)), scaled: box2.getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)) };
      model.position.y -= box2.min.y;
      model.position.x -= (box2.min.x + box2.max.x) / 2;
      model.position.z -= (box2.min.z + box2.max.z) / 2;
      this.catRoot.remove(this.stand);
      this.catRoot.add(model);
      this.mixer = new THREE.AnimationMixer(model);
      this.clips = Object.fromEntries(gltf.animations.map((c) => [c.name, c]));
      this.mixer.addEventListener('finished', (e) => { if (e.action === this.actions?.Jump_Start && this.anim === 'Jump_Start') this.play('Jump_Loop', 0.08); });
      this.actions = {};
      for (const name of Object.keys(this.clips)) this.actions[name] = this.mixer.clipAction(this.clips[name]);
      for (const name of ['Jump_Start', 'Death']) { const a = this.actions[name]; if (a) { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; } }
      this.anim = null;
      this.modelSize = size.clone().multiplyScalar(k);
      this.ready = true;
    }, undefined, (err) => console.warn('cat model failed to load, using a box', err));
  }

  play(name, fade = 0.15) {
    if (!this.actions || this.anim === name || !this.actions[name]) return;
    const next = this.actions[name];
    next.reset().play();
    if (this.anim && this.actions[this.anim]) this.actions[this.anim].crossFadeTo(next, fade, false);
    this.anim = name;
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // portrait phones see less road across, so pull back and widen the view
    this.portrait = w / h < 1;
    this.camera.fov = this.portrait ? 74 : 60;
    this.camera.updateProjectionMatrix();
  }

  // Build the meshes for a course. finish: draw the finish line.
  setCourse(course, { finish = false, fish = [] } = {}) {
    this.blocks = [];
    for (const c of [...this.world.children]) { this.world.remove(c); if (c.isInstancedMesh) c.dispose(); if (c.userData.ownGeometry) c.geometry.dispose(); }
    const end = courseEnd(course);
    // the road: one strip per lane plus a kerb each side, broken where there are holes
    const holes = course.filter((r) => r.kind === 'gap').map((r) => [r.s, r.s + GAP_LEN]);
    const laneHoles = [0, 1, 2].map((l) => course.filter((r) => r.kind === 'blocks' && r.lanes[l] === 'hole').map((r) => [r.s, r.s + HOLE_LEN]));
    const strip = (x, w, cuts) => {
      let a = -60;
      for (const [h0, h1] of [...cuts].sort((p, q) => p[0] - q[0])) { this.addRoad(x, w, a, h0); a = h1; }
      this.addRoad(x, w, a, end + 160);
    };
    const kerb = (ROAD_W - LANES * LANE_W) / 2;
    for (let l = 0; l < LANES; l++) strip(laneX(l), LANE_W, [...holes, ...laneHoles[l]]);
    strip(-ROAD_W / 2 + kerb / 2, kerb, holes);
    strip(ROAD_W / 2 - kerb / 2, kerb, holes);
    // lane markings, so you can feel the speed
    const inHole = (cuts, s) => cuts.some(([h0, h1]) => s + 0.7 > h0 && s - 0.7 < h1);
    const dashes = [];
    for (let s = -60; s < end + 160; s += 4) {
      if (inHole(holes, s)) continue;
      for (const l of [0, 1]) if (!inHole(laneHoles[l], s) && !inHole(laneHoles[l + 1], s)) dashes.push([laneX(l + 0.5), s]);
    }
    const inst = new THREE.InstancedMesh(this.geo.dash, this.mat.dash, dashes.length);
    const mtx = new THREE.Matrix4();
    dashes.forEach(([x, s], i) => { mtx.makeTranslation(x, 0.004, -s); inst.setMatrixAt(i, mtx); });
    this.world.add(inst);
    // blocks
    for (const r of course) {
      if (r.kind !== 'blocks') continue;
      r.lanes.forEach((type, l) => {
        if (!type || type === 'hole') return; // holes are cut out of the road instead
        const m = new THREE.Mesh(this.geo[type], this.mat.block);
        m.position.set(laneX(l), BLOCK[type].h / 2, -(r.s + BLOCK_D / 2));
        m.castShadow = true; m.receiveShadow = true;
        this.world.add(m);
        this.blocks.push(m);
      });
    }
    if (finish) {
      const z = -end;
      const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W, 0.8).rotateX(-Math.PI / 2), this.mat.teal);
      line.position.set(0, 0.006, z);
      const postGeo = new THREE.BoxGeometry(0.18, 3.2, 0.18);
      const p1 = new THREE.Mesh(postGeo, this.mat.block); p1.position.set(-ROAD_W / 2 + 0.1, 1.6, z);
      const p2 = p1.clone(); p2.position.x = ROAD_W / 2 - 0.1;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(ROAD_W, 0.4, 0.18), this.mat.teal); bar.position.set(0, 3.1, z);
      for (const m of [p1, p2, bar]) m.castShadow = true;
      this.world.add(line, p1, p2, bar);
    }
    // fish
    this.fishMeshes = new Map();
    for (const p of fish) {
      const m = new THREE.Mesh(this.geo.fish, this.mat.fish);
      m.position.set(laneX(p.lane), p.h, -p.s);
      m.castShadow = true;
      m.userData.fish = p;
      this.world.add(m);
      this.fishMeshes.set(p.id, m);
    }
  }

  addRoad(x, w, s0, s1) {
    if (s1 - s0 < 0.01) return;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.6, s1 - s0), this.mat.road);
    m.position.set(x, -0.3, -(s0 + s1) / 2);
    m.receiveShadow = true;
    m.userData.ownGeometry = true;
    this.world.add(m);
  }

  // A burst of teal where the cat caught a fish.
  catchFx(p) {
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(this.geo.puff, this.mat.spark);
      m.position.set(laneX(p.lane), p.h, 0);
      this.scene.add(m);
      const a = Math.random() * Math.PI * 2;
      this.puffs.push({ m, vx: Math.cos(a) * 2, vy: 1.5 + Math.random() * 2, vz: Math.sin(a) * 2 + 2, life: 0.45 });
    }
  }

  // A little puff of dust where the cat lands.
  puff(x) {
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(this.geo.puff, this.mat.puff);
      m.position.set(x + (Math.random() - 0.5) * 0.5, 0.05, 0.2 + Math.random() * 0.3);
      this.scene.add(m);
      this.puffs.push({ m, vx: (Math.random() - 0.5) * 1.2, vy: 0.8 + Math.random() * 1.2, vz: 1.5 + Math.random() * 2, life: 0.45 });
    }
  }

  // view: { s, x, y, dead }; o: { mode: 'idle'|'run'|'rewind'|'crashed', speed, thinking, dt }
  render(view, o) {
    const dt = o.dt;
    this.world.position.z = view.s;
    this.catRoot.position.set(view.x, view.y, 0);
    // lean into lane changes
    const vx = (view.x - this.lastX) / Math.max(dt, 1e-3);
    this.lastX = view.x;
    this.lean += (Math.max(-1, Math.min(1, vx / 12)) - this.lean) * Math.min(1, dt * 14);
    this.catRoot.rotation.z = -this.lean * 0.35;
    this.catRoot.rotation.y = -this.lean * 0.45;

    if (this.mixer) {
      if (o.mode === 'crashed') this.play('Death', 0.1);
      else if (o.mode === 'idle') this.play('Idle', 0.3);
      else if (view.y > 0.02) { if (this.lastY <= 0.02) { this.anim = this.anim === 'Jump_Start' ? null : this.anim; this.play('Jump_Start', 0.06); } }
      else this.play('Run', this.lastY > 0.02 ? 0.08 : 0.2);
      const run = this.actions.Run;
      if (run) run.timeScale = o.mode === 'rewind' ? -2 : 0.75 + (o.speed || 9) / 14;
      this.mixer.update(dt);
    }
    this.lastY = view.y;

    // blocks the cat has passed disappear, so they never sweep across the camera
    for (const m of this.blocks || []) m.visible = m.position.z + view.s < 1.2;

    // fish bob and turn; caught ones are gone
    const now = performance.now() / 1000;
    for (const [id, m] of this.fishMeshes) {
      const caught = o.taken && o.taken.has(id);
      m.visible = !caught;
      if (caught) continue;
      const p = m.userData.fish;
      m.position.y = p.h + Math.sin(now * 4 + id) * 0.06;
      m.rotation.y = now * 2.2 + id;
    }

    // thinking ring
    const target = o.thinking ? 0.7 : 0;
    this.mat.ring.opacity += (target - this.mat.ring.opacity) * Math.min(1, dt * 8);
    this.ring.position.x = view.x;
    const pulse = 1 + Math.sin(performance.now() / 180) * 0.06;
    this.ring.scale.set(pulse, 1, pulse);

    for (const p of this.puffs) {
      p.life -= dt; p.vy -= 4 * dt;
      p.m.position.x += p.vx * dt; p.m.position.y = Math.max(0.03, p.m.position.y + p.vy * dt); p.m.position.z += p.vz * dt;
      p.m.scale.setScalar(Math.max(0.01, p.life / 0.45));
    }
    for (let i = this.puffs.length - 1; i >= 0; i--) if (this.puffs[i].life <= 0) { this.scene.remove(this.puffs[i].m); this.puffs.splice(i, 1); }

    // camera: low, just behind, drifting a little toward the cat's lane
    const back = this.portrait ? 5.6 : 4.5, up = this.portrait ? 2.8 : 2.2;
    const cx = view.x * 0.85;
    const k = Math.min(1, dt * 6);
    this.camera.position.x += (cx - this.camera.position.x) * k;
    this.camera.position.y += (up + view.y * 0.25 - this.camera.position.y) * k;
    this.camera.position.z = back;
    this.camLook.set(this.camera.position.x * 0.8, this.portrait ? -0.6 : 0.7, -9);
    this.camera.lookAt(this.camLook);

    this.renderer.render(this.scene, this.camera);
  }

  // Where a point near the cat lands on screen, in CSS pixels.
  project(x, y, z = 0) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2 * window.innerWidth, y: (1 - v.y) / 2 * window.innerHeight };
  }
}

