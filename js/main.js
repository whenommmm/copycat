// Copycat: the browser game (drawing, input, phases and saving).
// The rules live in world.js and the cat's memory in brain.js.
import { GROUND, CAT_X, CAT_W, CAT_H, DUCK_H, SHAPES, PX_PER_M, newCat, step, features, teachCourse, runCourse, runSpeed, TEACH_SPEED } from './world.js';
import { Memory, Recorder } from './brain.js';

// ---------- canvas ----------
const W = 960, H = 540;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let scale = 1;
function fit() {
  const dpr = window.devicePixelRatio || 1;
  scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = `${W * scale}px`;
  canvas.style.height = `${H * scale}px`;
  canvas.width = Math.round(W * scale * dpr);
  canvas.height = Math.round(H * scale * dpr);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
}
window.addEventListener('resize', fit);
fit();

// ---------- saved progress ----------
const KEY = 'copycat/v1';
const today = () => new Date().toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
function load() {
  try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch (e) { /* storage blocked */ }
  return null;
}
const saved = load();
let memory = new Memory(saved ? saved.memory : null);
const stats = saved ? saved.stats : { runs: 0, best: 0, firstDay: today() };
let streak = saved ? saved.streak : 1;
if (saved && saved.lastDay) {
  const away = daysBetween(saved.lastDay, today());
  if (away === 1) streak += 1; else if (away > 1) streak = 1;
}
const dayNumber = daysBetween(stats.firstDay || today(), today()) + 1;
if (!saved || saved.bestDay !== today()) { stats.bestToday = 0; stats.starsToday = 0; }
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify({ memory, stats, streak, lastDay: today(), bestDay: today() })); } catch (e) { /* ignore */ }
}
const daySeed = Number(today().replace(/-/g, ''));

// ---------- sound ----------
let audio = null, muted = false;
function sfx(kind) {
  if (muted) return;
  if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; } }
  const t = audio.currentTime;
  const tone = (from, to, dur, vol, type = 'sine', delay = 0) => {
    const o = audio.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(from, t + delay); o.frequency.exponentialRampToValueAtTime(to, t + delay + dur);
    const g = audio.createGain(); g.gain.setValueAtTime(0.0001, t + delay); g.gain.linearRampToValueAtTime(vol, t + delay + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
    o.connect(g).connect(audio.destination); o.start(t + delay); o.stop(t + delay + dur + 0.02);
  };
  if (kind === 'jump') tone(380, 760, 0.13, 0.12, 'triangle');
  if (kind === 'catJump') tone(520, 1040, 0.12, 0.09, 'sine');
  if (kind === 'duck') tone(300, 180, 0.08, 0.08, 'triangle');
  if (kind === 'crash') { tone(220, 60, 0.35, 0.25, 'sawtooth'); tone(160, 40, 0.4, 0.15, 'square'); }
  if (kind === 'rewind') tone(900, 200, 0.6, 0.1, 'sawtooth');
  if (kind === 'learned') { tone(660, 660, 0.1, 0.12, 'triangle'); tone(990, 990, 0.16, 0.12, 'triangle', 0.1); }
  if (kind === 'tick') tone(800, 600, 0.04, 0.05, 'square');
}

// ---------- state ----------
const DT = 1 / 60;
// Test hook: ?autopilot lets a scripted teacher play the teaching parts (used by automated browser checks).
const autopilot = new URLSearchParams(location.search).has('autopilot') ? (c, crs, sp) => {
  const f = features(c, crs, sp);
  const t = f[0];
  if (f[1] && t < 0.17 && c.y === 0) return { jump: true, duck: false };
  if (f[3] && t < 0.06 && c.y === 0) return { jump: true, duck: false };
  if (f[4] && t < 0.2 && c.y === 0) return { jump: true, duck: false };
  if (f[2] && t < 0.3 && t > -0.4) return { jump: false, duck: true };
  return { jump: false, duck: false };
} : null;
let phase = 'title'; // title | teach | toWatch | watch | crashed | rewind | rescue | end | confirmForget
let course = [];
let cat = newCat();
let time = 0;            // seconds into the current course
let recorder = null;
let snaps = [];          // recent states, for rewinding
let rescuesLeft = 3;
let failAt = null;
let rescueStartSize = 0;
let phaseTimer = 0;
let rewindFrom = null, rewindTo = null;
let thought = null;      // { action, life } shown above the cat when it uses a memory
let flash = { jump: 0, duck: 0 };
let banner = null;       // { text, life }
let wasInAir = false;
const dust = [];
let lessonsThisRun = 0;
let lastRun = null;
let runOver = false;

const speedNow = () => (phase === 'teach' || (phase === 'rewind' && rewindTo && rewindTo.teach) ? TEACH_SPEED : runSpeed(time));
const metres = () => Math.max(0, Math.round(cat.s / PX_PER_M));

function snapshot() {
  snaps.push({ cat: { ...cat }, time, size: memory.size });
  if (snaps.length > 240) snaps.shift();
}

function startTeach(fresh) {
  if (fresh) memory = new Memory();
  course = teachCourse();
  cat = newCat(); time = 0; snaps = [];
  recorder = new Recorder(memory);
  phase = 'teach';
  banner = { text: 'SHOW IT HOW', life: 1.6 };
}

function startWatch() {
  course = runCourse(daySeed, { day: dayNumber });
  cat = newCat(); time = 0; snaps = [];
  rescuesLeft = 3; lessonsThisRun = 0; recorder = null;
  phase = 'watch';
  banner = { text: 'NOW IT RUNS ALONE', life: 1.6 };
}

function finishRun(finished = false) {
  stats.runs++;
  const m = metres();
  const stars = finished ? (lessonsThisRun === 0 ? 3 : lessonsThisRun === 1 ? 2 : 1) : 0;
  lastRun = { metres: m, lessons: lessonsThisRun, newBest: m > stats.best, finished, stars };
  if (finished) stats.starsToday = Math.max(stats.starsToday || 0, stars);
  stats.best = Math.max(stats.best, m);
  stats.bestToday = Math.max(stats.bestToday || 0, m);
  persist();
  phase = 'end';
}

// ---------- input ----------
const input = { jump: false, duck: false };
let duckPointer = null;
function toGame(e) { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }; }
const buttons = [];
const hit = (x, y) => buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);

function press(id) {
  sfx('tick');
  if (id === 'start') startTeach(false);
  if (id === 'run') startWatch();
  if (id === 'teachAgain') startTeach(false);
  if (id === 'forget') phase = 'confirmForget';
  if (id === 'forgetYes') { memory = new Memory(); stats.best = 0; stats.bestToday = 0; persist(); startTeach(true); }
  if (id === 'forgetNo') phase = 'title';
  if (id === 'mute') muted = !muted;
}

const controlling = () => phase === 'teach' || phase === 'rescue';
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const p = toGame(e);
  const b = hit(p.x, p.y);
  if (b) { press(b.id); return; }
  if (phase === 'title' && memory.size === 0) { startTeach(false); return; }
  if (!controlling()) return;
  if (p.x < W / 2) { input.duck = true; duckPointer = e.pointerId; }
  else input.jump = true;
});
canvas.addEventListener('pointerup', (e) => { if (e.pointerId === duckPointer) { input.duck = false; duckPointer = null; } });
canvas.addEventListener('pointercancel', () => { input.duck = false; duckPointer = null; });
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyS'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (phase === 'title' && (e.code === 'Space' || e.code === 'Enter')) { memory.size === 0 ? startTeach(false) : startWatch(); return; }
  if (phase === 'end' && (e.code === 'Space' || e.code === 'Enter')) { startWatch(); return; }
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') input.jump = true;
  if (e.code === 'ArrowDown' || e.code === 'KeyS') input.duck = true;
  if (e.code === 'KeyM') muted = !muted;
});
window.addEventListener('keyup', (e) => { if (e.code === 'ArrowDown' || e.code === 'KeyS') input.duck = false; });

// ---------- simulation (fixed steps, same rules as the tests) ----------
function physicsStep() {
  const speed = speedNow();
  let act;
  if (controlling()) {
    act = autopilot ? autopilot(cat, course, speed) : { jump: input.jump, duck: input.duck };
    if (cat.y === 0) recorder.frame(features(cat, course, speed), act.jump && cat.y === 0 ? 'jump' : act.duck ? 'duck' : 'run', time);
    if (act.jump && cat.y === 0) sfx('jump');
    input.jump = false;
  } else {
    const d = memory.decide(features(cat, course, speed));
    act = { jump: d.action === 'jump', duck: d.action === 'duck' };
    if (d.action !== 'run' && cat.y === 0) {
      if (!thought || thought.action !== d.action || thought.life < 0.2) { thought = { action: d.action, life: 0.55 }; flash[d.action] = 0.4; }
      if (d.action === 'jump') sfx('catJump');
    }
  }
  snapshot();
  step(cat, course, speed, act, DT);
  time += DT;
  const inAir = cat.y > 0;
  if (wasInAir && !inAir) for (let i = 0; i < 6; i++) dust.push({ x: CAT_X + CAT_W / 2 + (Math.random() - 0.5) * 30, y: GROUND, vx: (Math.random() - 0.5) * 60, vy: -Math.random() * 60, life: 0.4 });
  wasInAir = inAir;
}

function onCrash() {
  sfx('crash');
  failAt = cat.deadBy;
  if (phase === 'teach') {
    // a slip while teaching: rewind a moment and forget the slip
    beginRewind(90, true);
    return;
  }
  if (phase === 'rescue') { beginRewind(120, false, true); return; }
  runOver = rescuesLeft === 0;
  if (!runOver) rescuesLeft--;
  phase = 'crashed'; phaseTimer = runOver ? 1.1 : 0.9;
}

function beginRewind(frames, teach, retryRescue = false) {
  const target = snaps[Math.max(0, snaps.length - frames)] || { cat: newCat(), time: 0, size: memory.size };
  rewindFrom = { cat: { ...cat }, time };
  rewindTo = { ...target, teach, retryRescue };
  phase = 'rewind'; phaseTimer = 0.7;
  sfx('rewind');
}

function endRewind() {
  cat = { ...rewindTo.cat, dead: false, deadBy: null };
  time = rewindTo.time;
  snaps = [];
  if (rewindTo.teach) {
    memory.forgetSince(rewindTo.size); recorder.discard();
    phase = 'teach';
  } else {
    // a failed demonstration is forgotten, so the cat only learns from the one that worked
    if (rewindTo.retryRescue) memory.forgetSince(rescueStartSize);
    else rescueStartSize = memory.size;
    recorder = new Recorder(memory);
    phase = 'rescue';
    banner = { text: 'YOUR TURN: SHOW IT', life: 1.4 };
  }
}

function update(dt) {
  phaseTimer -= dt;
  if (banner) { banner.life -= dt; if (banner.life <= 0) banner = null; }
  if (thought) { thought.life -= dt; if (thought.life <= 0) thought = null; }
  flash.jump = Math.max(0, flash.jump - dt); flash.duck = Math.max(0, flash.duck - dt);
  for (const d of dust) { d.x += d.vx * dt; d.y += d.vy * dt; d.life -= dt; }
  for (let i = dust.length - 1; i >= 0; i--) if (dust[i].life <= 0) dust.splice(i, 1);

  if (phase === 'teach' || phase === 'watch' || phase === 'rescue') {
    acc += dt;
    while (acc >= DT) {
      acc -= DT;
      physicsStep();
      if (cat.dead) { onCrash(); acc = 0; break; }
      if (phase === 'teach' && cat.s > course[course.length - 1].x + 300) {
        recorder.flushAll(); memory.lessons++; persist();
        phase = 'toWatch'; phaseTimer = 1.4; sfx('learned');
        break;
      }
      if (phase === 'watch' && cat.s > course[course.length - 1].x + 300) { finishRun(true); break; }
      if (phase === 'rescue' && cat.s + CAT_X > failAt.x + (SHAPES[failAt.type].w || 0) + 60) {
        recorder.flushAll(); recorder = null; memory.lessons++; lessonsThisRun++; persist();
        phase = 'watch'; thought = { action: 'got', life: 1.0 }; sfx('learned');
        break;
      }
    }
  } else acc = 0;

  if (phase === 'toWatch' && phaseTimer <= 0) startWatch();
  if (phase === 'crashed' && phaseTimer <= 0) {
    if (runOver) finishRun(); // out of rescues: the run is over
    else beginRewind(120, false);
  }
  if (phase === 'rewind' && phaseTimer <= 0) endRewind();
}
let acc = 0;

// ---------- drawing ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, size, color = '#fff', align = 'center', weight = '800') {
  ctx.font = `${weight} ${size}px "Trebuchet MS", Arial, sans-serif`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function button(id, x, y, w, h, label, primary = true, size = 22) {
  buttons.push({ id, x, y, w, h });
  roundRect(x, y, w, h, 14);
  ctx.fillStyle = primary ? '#ffcf5c' : 'rgba(255,255,255,0.12)'; ctx.fill();
  if (!primary) { ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 2; ctx.stroke(); }
  text(label, x + w / 2, y + h / 2 + 1, size, primary ? '#2a1638' : '#ffffff');
}

function drawSky(s) {
  const g = ctx.createLinearGradient(0, 0, 0, GROUND);
  g.addColorStop(0, '#2a1a5e'); g.addColorStop(0.55, '#e9637a'); g.addColorStop(1, '#ffc187');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, GROUND);
  ctx.fillStyle = 'rgba(255,236,190,0.9)'; ctx.beginPath(); ctx.arc(720, 300, 62, 0, Math.PI * 2); ctx.fill();
  const hills = (offset, base, amp, color, freq) => {
    ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(0, GROUND);
    for (let x = 0; x <= W; x += 16) ctx.lineTo(x, base - amp * (0.5 + 0.5 * Math.sin((x + offset) * freq)) - amp * 0.4 * Math.sin((x + offset) * freq * 2.3));
    ctx.lineTo(W, GROUND); ctx.fill();
  };
  hills(s * 0.15, 360, 60, 'rgba(120,52,110,0.55)', 0.006);
  hills(s * 0.35, 400, 45, 'rgba(70,32,82,0.8)', 0.011);
}

function drawGround(s) {
  ctx.fillStyle = '#2b1838'; ctx.fillRect(0, GROUND, W, H - GROUND);
  ctx.fillStyle = '#ffb38a'; ctx.fillRect(0, GROUND, W, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  for (let x = -((s * 1) % 80); x < W; x += 80) ctx.fillRect(x, GROUND + 26, 36, 4);
  for (const o of course) {
    const x = o.x - s;
    if (x > W + 60) break;
    if (x + 120 < 0) continue;
    if (o.type === 'gap') {
      ctx.fillStyle = '#0f0818'; ctx.fillRect(x, GROUND, SHAPES.gap.w, H - GROUND);
      ctx.fillStyle = '#2b1838'; ctx.fillRect(x - 3, GROUND, 3, H - GROUND); ctx.fillRect(x + SHAPES.gap.w, GROUND, 3, H - GROUND);
    }
  }
}

function drawFinish(s) {
  if (phase !== 'watch' && phase !== 'crashed' && phase !== 'rewind' && phase !== 'rescue') return;
  const x = course[course.length - 1].x + 300 - s + CAT_X;
  if (x > W + 20 || x < -40) return;
  for (let i = 0; i < 12; i++) { ctx.fillStyle = i % 2 ? '#ffffff' : '#140d1f'; ctx.fillRect(x, GROUND - 120 + i * 10, 10, 10); ctx.fillStyle = i % 2 ? '#140d1f' : '#ffffff'; ctx.fillRect(x + 10, GROUND - 120 + i * 10, 10, 10); }
}

function drawObstacles(s) {
  for (const o of course) {
    const x = o.x - s;
    if (x > W + 60) break;
    if (x + 120 < 0) continue;
    const sh = SHAPES[o.type];
    if (o.type === 'box' || o.type === 'tall') {
      const h = sh.top, y = GROUND - h;
      ctx.fillStyle = o.type === 'tall' ? '#ff9e7a' : '#ffe2b8'; roundRect(x, y, sh.w, h, 4); ctx.fill();
      ctx.strokeStyle = 'rgba(80,30,40,0.55)'; ctx.lineWidth = 3; roundRect(x + 1.5, y + 1.5, sh.w - 3, h - 3, 3); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + 6, y + 6); ctx.lineTo(x + sh.w - 6, y + h - 6); ctx.moveTo(x + sh.w - 6, y + 6); ctx.lineTo(x + 6, y + h - 6); ctx.stroke();
    }
    if (o.type === 'bird') {
      const y = GROUND - (sh.top + sh.bottom) / 2, flap = Math.sin(performance.now() / 90 + o.x) * 9;
      ctx.fillStyle = '#3a1d4a';
      ctx.beginPath(); ctx.ellipse(x + sh.w / 2, y, sh.w / 2 - 4, 10, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x + 10, y - 2); ctx.lineTo(x + sh.w / 2, y - 18 - flap); ctx.lineTo(x + sh.w - 10, y - 2); ctx.fill();
      ctx.fillStyle = '#ffcf5c'; ctx.beginPath(); ctx.moveTo(x - 2, y); ctx.lineTo(x + 8, y - 4); ctx.lineTo(x + 8, y + 4); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + 12, y - 3, 2.5, 0, Math.PI * 2); ctx.fill();
    }
  }
}

// The cat. In "watch" its eyes glow: it's thinking for itself.
function drawCat(c, thinking, tint) {
  const ducking = c.ducking && c.y === 0;
  const h = ducking ? DUCK_H : CAT_H;
  const x = CAT_X, y = GROUND - c.y - h;
  const run = c.y === 0 ? Math.sin(c.s / 14) : 0;
  ctx.save();
  if (tint) ctx.globalAlpha = 0.9;
  ctx.fillStyle = '#140d1f';
  // tail
  ctx.strokeStyle = '#140d1f'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x + 4, y + h * 0.45); ctx.quadraticCurveTo(x - 18, y + h * 0.2 - run * 6, x - 12, y - 8 - run * 4); ctx.stroke();
  // body
  roundRect(x, y + h * 0.3, CAT_W, h * 0.55, 10); ctx.fill();
  // legs
  ctx.lineWidth = 6;
  if (c.y === 0) {
    ctx.beginPath(); ctx.moveTo(x + 10, y + h * 0.8); ctx.lineTo(x + 10 + run * 5, GROUND); ctx.moveTo(x + 34, y + h * 0.8); ctx.lineTo(x + 34 - run * 5, GROUND); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.moveTo(x + 10, y + h * 0.8); ctx.lineTo(x + 2, y + h + 4); ctx.moveTo(x + 34, y + h * 0.8); ctx.lineTo(x + 44, y + h + 2); ctx.stroke();
  }
  // head and ears
  const hx = x + CAT_W - 4, hy = y + h * 0.28;
  ctx.beginPath(); ctx.arc(hx, hy, ducking ? 11 : 13, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(hx - 11, hy - 6); ctx.lineTo(hx - 6, hy - 22); ctx.lineTo(hx - 1, hy - 9); ctx.fill();
  ctx.beginPath(); ctx.moveTo(hx + 1, hy - 9); ctx.lineTo(hx + 8, hy - 22); ctx.lineTo(hx + 12, hy - 5); ctx.fill();
  // eyes
  if (thinking) { ctx.shadowColor = '#5cf2ff'; ctx.shadowBlur = 12; }
  ctx.fillStyle = thinking ? '#7df5ff' : '#ffcf5c';
  ctx.beginPath(); ctx.ellipse(hx + 1, hy - 1, 3, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(hx + 8, hy - 1, 3, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// A thought bubble above the cat: which memory it just used.
function drawThought() {
  if (!thought) return;
  const a = Math.min(1, thought.life * 4);
  const x = CAT_X + 36, y = GROUND - cat.y - 104;
  ctx.save(); ctx.globalAlpha = a;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x - 18, y + 26, 5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x - 26, y + 38, 3, 0, Math.PI * 2); ctx.fill();
  if (thought.action === 'got') { heart(x, y + 2, 11, '#ff5c8a'); }
  else arrow(x, y, thought.action === 'jump' ? -1 : 1, thought.action === 'jump' ? '#ff9e3d' : '#4b8dff', 13);
  ctx.restore();
}
function arrow(x, y, dir, color, s) {
  ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(x, y + dir * s); ctx.lineTo(x - s, y - dir * s * 0.1); ctx.lineTo(x - s * 0.4, y - dir * s * 0.1); ctx.lineTo(x - s * 0.4, y - dir * s);
  ctx.lineTo(x + s * 0.4, y - dir * s); ctx.lineTo(x + s * 0.4, y - dir * s * 0.1); ctx.lineTo(x + s, y - dir * s * 0.1); ctx.closePath(); ctx.fill();
}
function heart(x, y, s, color) {
  ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(x, y + s * 0.8); ctx.bezierCurveTo(x - s * 1.4, y - s * 0.2, x - s * 0.6, y - s * 1.2, x, y - s * 0.4);
  ctx.bezierCurveTo(x + s * 0.6, y - s * 1.2, x + s * 1.4, y - s * 0.2, x, y + s * 0.8); ctx.fill();
}

function drawHUD() {
  // top-left: who is in control
  if (controlling()) {
    const on = Math.floor(performance.now() / 400) % 2 === 0;
    ctx.fillStyle = on ? '#ff4d5e' : 'rgba(255,77,94,0.35)'; ctx.beginPath(); ctx.arc(34, 34, 10, 0, Math.PI * 2); ctx.fill();
    text('TEACHING', 54, 35, 18, '#ffffff', 'left');
  } else if (phase === 'watch' || phase === 'crashed' || phase === 'rewind') {
    ctx.fillStyle = '#7df5ff'; ctx.beginPath(); ctx.ellipse(34, 34, 13, 8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#140d1f'; ctx.beginPath(); ctx.arc(34, 34, 4.5, 0, Math.PI * 2); ctx.fill();
    text('ON ITS OWN', 56, 35, 18, '#ffffff', 'left');
    for (let i = 0; i < 3; i++) heart(40 + i * 26, 68, 9, i < rescuesLeft ? '#ff5c8a' : 'rgba(255,255,255,0.18)');
  }
  // top-centre: distance
  if (phase !== 'teach' && phase !== 'toWatch') {
    text(`${metres()} m`, W / 2, 34, 28, '#ffffff');
    const end = course.length ? course[course.length - 1].x + 300 : 1;
    const u = Math.min(1, cat.s / end);
    ctx.fillStyle = 'rgba(255,255,255,0.18)'; roundRect(W / 2 - 110, 56, 220, 6, 3); ctx.fill();
    ctx.fillStyle = '#7df5ff'; roundRect(W / 2 - 110, 56, Math.max(6, 220 * u), 6, 3); ctx.fill();
  }
  // top-right: what it has learned
  const sk = memory.skills;
  const fx = W - 170;
  ctx.save();
  ctx.globalAlpha = 0.85 + flash.jump; arrow(fx, 36, -1, '#ff9e3d', 11); ctx.restore();
  text(`${sk.jump}`, fx + 18, 37, 20, '#ffffff', 'left');
  ctx.save(); ctx.globalAlpha = 0.85 + flash.duck; arrow(fx + 80, 36, 1, '#4b8dff', 11); ctx.restore();
  text(`${sk.duck}`, fx + 98, 37, 20, '#ffffff', 'left');
  text('things it learned from you', W - 22, 64, 11, 'rgba(255,255,255,0.65)', 'right', '600');
  button('mute', W - 70, H - 46, 52, 30, muted ? 'SFX' : 'MUTE', false, 12);
}

// On-screen control hints while you're teaching.
function drawControls() {
  const a = 0.13 + (input.duck ? 0.12 : 0);
  ctx.fillStyle = `rgba(75,141,255,${a})`; ctx.fillRect(0, GROUND + 8, W / 2 - 4, H - GROUND - 8);
  ctx.fillStyle = 'rgba(255,158,61,0.13)'; ctx.fillRect(W / 2 + 4, GROUND + 8, W / 2 - 4, H - GROUND - 8);
  arrow(W / 4 - 70, GROUND + 52, 1, '#4b8dff', 12); text('HOLD  ·  DUCK', W / 4 + 10, GROUND + 53, 17, '#cfe0ff');
  arrow(W * 3 / 4 - 70, GROUND + 52, -1, '#ff9e3d', 12); text('TAP  ·  JUMP', W * 3 / 4 + 10, GROUND + 53, 17, '#ffe0c0');
}

function overlay() { ctx.fillStyle = 'rgba(20,10,32,0.78)'; ctx.fillRect(0, 0, W, H); }

function drawTitle() {
  overlay();
  text('COPYCAT', W / 2, 120, 76, '#ffcf5c', 'center', '900');
  text('You teach. It runs.', W / 2, 182, 26, '#ffffff', 'center', '700');
  if (memory.size === 0) {
    text('Show the cat how to run. Then it tries alone,', W / 2, 250, 19, 'rgba(255,255,255,0.85)', 'center', '600');
    text('copying what you did in moments like this.', W / 2, 278, 19, 'rgba(255,255,255,0.85)', 'center', '600');
    arrow(W / 2 - 150, 340, -1, '#ff9e3d', 14); text('TAP  jump', W / 2 - 80, 341, 20, '#ffe0c0');
    arrow(W / 2 + 70, 340, 1, '#4b8dff', 14); text('HOLD  duck', W / 2 + 145, 341, 20, '#cfe0ff');
    text('tap the right side, hold the left side · or Space / ↑ and ↓', W / 2, 382, 14, 'rgba(255,255,255,0.55)', 'center', '600');
    text('TAP TO START', W / 2, 452, 26, '#ffcf5c');
  } else {
    const sk = memory.skills;
    text(`It remembers ${sk.jump} jumps and ${sk.duck} ducks you showed it.`, W / 2, 246, 20, 'rgba(255,255,255,0.9)', 'center', '600');
    text(`${stats.starsToday ? `Today: ${'★'.repeat(stats.starsToday)}${'☆'.repeat(3 - stats.starsToday)}   ·   ` : stats.best ? `Best: ${stats.best} m   ·   ` : ''}Day ${streak} in a row`, W / 2, 278, 17, 'rgba(255,255,255,0.65)', 'center', '600');
    if (dayNumber >= 2) text('New today: tall crates from the start. It has never been taught them.', W / 2, 310, 15, '#ff9e7a', 'center', '700');
    button('run', W / 2 - 150, 350, 300, 64, 'LET IT RUN', true, 26);
    button('teachAgain', W / 2 - 150, 428, 145, 40, 'teach more', false, 16);
    button('forget', W / 2 + 5, 428, 145, 40, 'forget all', false, 16);
  }
}

function star(x, y, r, on) {
  ctx.fillStyle = on ? '#ffcf5c' : 'rgba(255,255,255,0.15)'; ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill();
}
function drawEnd() {
  overlay();
  if (lastRun.finished) {
    text("TODAY'S COURSE: CLEARED", W / 2, 92, 26, '#7df5ff');
    for (let i = 0; i < 3; i++) star(W / 2 - 80 + i * 80, 160, 32, i < lastRun.stars);
    text(lastRun.lessons === 0 ? 'All on its own. Perfect.' : `It needed ${lastRun.lessons} rescue lesson${lastRun.lessons === 1 ? '' : 's'}. Fewer lessons, more stars.`, W / 2, 228, 20, '#ffffff', 'center', '600');
  } else {
    text(`${lastRun.metres} m`, W / 2, 120, 84, '#ffcf5c', 'center', '900');
    text(lastRun.newBest ? 'NEW BEST' : `best ${stats.best} m`, W / 2, 180, 22, lastRun.newBest ? '#7df5ff' : 'rgba(255,255,255,0.7)');
    text(`It ran on its own with ${lastRun.lessons} rescue lesson${lastRun.lessons === 1 ? '' : 's'} from you, then ran out.`, W / 2, 236, 20, '#ffffff', 'center', '600');
  }
  text('It keeps everything you taught it. Run again and it goes further.', W / 2, 272, 17, 'rgba(255,255,255,0.75)', 'center', '600');
  text('Tomorrow: a new course, and crates it has never been taught.', W / 2, 306, 15, '#ff9e7a', 'center', '700');
  button('run', W / 2 - 150, 350, 300, 64, 'RUN AGAIN', true, 26);
  button('teachAgain', W / 2 - 150, 428, 145, 40, 'teach more', false, 16);
  button('forget', W / 2 + 5, 428, 145, 40, 'forget all', false, 16);
}

function drawConfirm() {
  overlay();
  text('Forget everything?', W / 2, 190, 36, '#ffffff');
  text('The cat forgets all your lessons and your best distance.', W / 2, 240, 18, 'rgba(255,255,255,0.8)', 'center', '600');
  button('forgetYes', W / 2 - 230, 290, 210, 56, 'FORGET', true, 22);
  button('forgetNo', W / 2 + 20, 290, 210, 56, 'KEEP IT', false, 22);
}

// ---------- loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  buttons.length = 0;

  // during a rewind, slide the world back from the crash to the rewind point
  let view = cat;
  if (phase === 'rewind') {
    const u = 1 - Math.max(0, phaseTimer) / 0.7;
    const e = u * u * (3 - 2 * u);
    view = { ...rewindTo.cat, s: rewindFrom.cat.s + (rewindTo.cat.s - rewindFrom.cat.s) * e, y: rewindFrom.cat.y + (rewindTo.cat.y - rewindFrom.cat.y) * e, ducking: false };
  }
  drawSky(view.s);
  drawGround(view.s);
  drawObstacles(view.s);
  drawFinish(view.s);
  for (const d of dust) { ctx.globalAlpha = Math.max(0, d.life * 2); ctx.fillStyle = '#ffd3a3'; ctx.fillRect(d.x - 2, d.y - 2, 4, 4); }
  ctx.globalAlpha = 1;
  const thinking = phase === 'watch' || phase === 'crashed';
  drawCat(view, thinking, false);
  if (phase === 'watch') drawThought();
  if (phase === 'crashed') { text('?!', CAT_X + 30, GROUND - cat.y - 92, 34, '#ffffff'); }
  if (phase === 'rewind') {
    ctx.fillStyle = 'rgba(125,245,255,0.12)'; ctx.fillRect(0, 0, W, H);
    for (let y = (now / 6) % 12; y < H; y += 12) { ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillRect(0, y, W, 3); }
    text('◀◀', W / 2, H / 2 - 40, 60, 'rgba(255,255,255,0.85)');
  }
  if (phase !== 'title' && phase !== 'confirmForget') drawHUD();
  if (controlling()) drawControls();
  if (phase === 'toWatch') { overlay(); text('LESSON LEARNED', W / 2, H / 2 - 20, 48, '#ffcf5c'); text('now it runs alone', W / 2, H / 2 + 30, 22, '#ffffff', 'center', '600'); }
  if (banner) { ctx.globalAlpha = Math.min(1, banner.life * 2); text(banner.text, W / 2, 150, 40, '#ffffff'); ctx.globalAlpha = 1; }
  if (phase === 'title') drawTitle();
  if (phase === 'end') drawEnd();
  if (phase === 'confirmForget') drawConfirm();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__copycat = { get phase() { return phase; }, get metres() { return metres(); }, get memory() { return memory; }, get rescuesLeft() { return rescuesLeft; } };
