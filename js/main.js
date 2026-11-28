// Copycat: the browser game (input, phases, the HUD and saving).
// The rules live in world.js, the cat's memory in brain.js and the 3D view in scene3d.js.
import { newCat, step, features, possible, catchFish, makeFish, rowsAhead, teachCourse, runCourse, runSpeed, courseEnd, rowEnd, CAT_LEN, TEACH_SPEED } from './world.js';
import { Memory, Recorder } from './brain.js';
import { teacher } from './teacher.js';
import { View3D } from './scene3d.js';

const view3d = new View3D(document.getElementById('scene'));

// ---------- HUD canvas (drawn over the 3D view) ----------
// Everything is laid out in a logical space at least 600 wide and 540 tall, so it fits phones too.
const canvas = document.getElementById('hud');
const ctx = canvas.getContext('2d');
let W = 960, H = 540, scale = 1;
function fit() {
  const dpr = window.devicePixelRatio || 1;
  scale = Math.min(window.innerWidth / 600, window.innerHeight / 540);
  W = window.innerWidth / scale; H = window.innerHeight / scale;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
}
window.addEventListener('resize', fit);
fit();

// SphereRunner's palette: light grey, black, a teal accent.
const INK = '#151515', SUB = 'rgba(21,21,21,0.6)', TEAL = '#2f8a98', RED = '#d64541', PANEL = 'rgba(234,234,234,0.9)';
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

// ---------- saved progress ----------
const KEY = 'copycat/v3'; // v3: the cat also sees fish, so older memories don't fit
const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const params = new URLSearchParams(location.search);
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
// Which of your days this is (day 2 brings squeeze walls, day 3 holes). ?day=3 previews a later day.
const dayNumber = Number(params.get('day')) || daysBetween(stats.firstDay || today(), today()) + 1;
if (!saved || saved.bestDay !== today()) { stats.bestToday = 0; stats.starsToday = 0; stats.fishToday = 0; }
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
  if (kind === 'hop') tone(520, 420, 0.07, 0.08, 'triangle');
  if (kind === 'catJump') tone(520, 1040, 0.12, 0.09, 'sine');
  if (kind === 'catHop') tone(700, 560, 0.07, 0.07, 'sine');
  if (kind === 'crash') { tone(220, 60, 0.35, 0.25, 'sawtooth'); tone(160, 40, 0.4, 0.15, 'square'); }
  if (kind === 'rewind') tone(900, 200, 0.6, 0.1, 'sawtooth');
  if (kind === 'learned') { tone(660, 660, 0.1, 0.12, 'triangle'); tone(990, 990, 0.16, 0.12, 'triangle', 0.1); }
  if (kind === 'tick') tone(800, 600, 0.04, 0.05, 'square');
  if (kind === 'fish') { tone(1100, 1500, 0.06, 0.07, 'sine'); tone(1500, 1500, 0.07, 0.05, 'sine', 0.05); }
}

// ---------- state ----------
const DT = 1 / 60;
// Test hook: ?autopilot lets a scripted teacher play the teaching parts (used by automated browser checks).
const autopilot = params.has('autopilot') ? teacher(0, 1, { greedy: params.has('greedy') }) : null;
let phase = 'title'; // title | teach | toWatch | watch | crashed | rewind | rescue | end | confirmForget
let course = teachCourse();
let fish = makeFish(course, 1);
// Fish caught on this course, in order (so a rewind can put them back). byCat: caught by the cat on
// its own; only those count toward your score.
const caught = { list: [], set: new Set() };
let crashes = [];        // where the cat crashed on this run (for the share card)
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
const flash = { jump: 0, dodge: 0, fish: 0 };
let banner = null;       // { text, life }
// Hints during your first lesson: one per kind of thing, the first time it comes up.
let tip = null;          // { text, life }
let tipsShown = new Set();
function lessonTips() {
  if (phase !== 'teach' || memory.lessons > 0) return;
  const front = cat.s + CAT_LEN / 2;
  const show = (key, text) => { if (!tipsShown.has(key)) { tipsShown.add(key); tip = { text, life: 2.6 }; } };
  const [r] = rowsAhead(cat, course, 1);
  if (r && (r.s - front) / TEACH_SPEED < 1.5) {
    const cells = r.kind === 'gap' ? ['gap'] : r.lanes;
    if (r.kind === 'gap') show('gap', 'A hole across the road: jump it');
    else if (cells[cat.lane] === 'tall') show('tall', 'Tall block: change lanes');
    else if (cells[cat.lane] === 'low') show('low', 'Low block: jump it, or go round. It will copy whichever you do');
  }
  const p = fish.find((q) => q.s > front && !caught.set.has(q.id));
  if (p && (p.s - front) / TEACH_SPEED < 1.3 && tipsShown.size >= 2) show('fish', 'Fish! Grab them and it will learn to grab them too');
}
let lessonsThisRun = 0;
let lastRun = null;
let runOver = false;
let acc = 0;
view3d.setCourse(course, { fish });

const speedNow = () => (phase === 'teach' || (phase === 'rewind' && rewindTo && rewindTo.teach) ? TEACH_SPEED : runSpeed(time));
const metres = () => Math.max(0, Math.round(cat.s));

const fishByCat = () => caught.list.filter((c) => c.byCat).length;
const fishByYou = () => caught.list.length - fishByCat();
function resetCaught(n = 0) {
  caught.list.length = n;
  caught.set = new Set(caught.list.map((c) => c.id));
}

function snapshot() {
  snaps.push({ cat: { ...cat }, time, size: memory.size, caughtLen: caught.list.length });
  if (snaps.length > 240) snaps.shift();
}

function startTeach(fresh) {
  tipsShown = new Set(); tip = null;
  if (fresh) memory = new Memory();
  course = teachCourse();
  fish = makeFish(course, 1);
  resetCaught();
  view3d.setCourse(course, { fish });
  cat = newCat(); time = 0; snaps = [];
  recorder = new Recorder(memory);
  phase = 'teach';
  banner = { text: 'SHOW IT HOW', life: 1.6 };
}

function startWatch() {
  course = runCourse(daySeed, { day: dayNumber });
  fish = makeFish(course, daySeed % 100000);
  resetCaught(); crashes = [];
  view3d.setCourse(course, { finish: true, fish });
  cat = newCat(); time = 0; snaps = [];
  rescuesLeft = 3; lessonsThisRun = 0; recorder = null;
  phase = 'watch';
  banner = { text: 'NOW IT RUNS ALONE', life: 1.6 };
}

function finishRun(finished = false) {
  stats.runs++;
  const m = metres();
  const stars = finished ? (lessonsThisRun === 0 ? 3 : lessonsThisRun === 1 ? 2 : 1) : 0;
  const f = fishByCat();
  lastRun = { metres: m, lessons: lessonsThisRun, newBest: m > stats.best, finished, stars, fish: f, fishTotal: fish.length, newFishBest: f > (stats.fishToday || 0) && f > 0, crashes: crashes.slice(), end: courseEnd(course) };
  if (finished) stats.starsToday = Math.max(stats.starsToday || 0, stars);
  stats.fishToday = Math.max(stats.fishToday || 0, f);
  stats.fishBest = Math.max(stats.fishBest || 0, f);
  shareMsg = null;
  stats.best = Math.max(stats.best, m);
  stats.bestToday = Math.max(stats.bestToday || 0, m);
  persist();
  phase = 'end';
}

// ---------- input ----------
// Presses wait a quarter of a second for the cat to be able to do them (say, a hop pressed
// while it's still finishing the last hop), so quick double hops work.
const queue = [];
function want(a) { queue.push({ a, t: performance.now() }); }
function takeInput(c) {
  const now = performance.now();
  while (queue.length && now - queue[0].t > 250) queue.shift();
  for (let i = 0; i < queue.length; i++) if (possible(c, queue[i].a)) return queue.splice(i, 1)[0].a;
  return 'run';
}

function toGame(e) { return { x: e.clientX / scale, y: e.clientY / scale }; }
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
  if (id === 'share') share();
}

const controlling = () => phase === 'teach' || phase === 'rescue';
let swipe = null;
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const p = toGame(e);
  const b = hit(p.x, p.y);
  if (b) { press(b.id); return; }
  if (phase === 'title' && memory.size === 0) { startTeach(false); return; }
  if (!controlling()) return;
  swipe = { x: e.clientX, y: e.clientY, id: e.pointerId, used: false };
});
canvas.addEventListener('pointermove', (e) => {
  if (!swipe || swipe.used || e.pointerId !== swipe.id) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, min = 26;
  if (Math.abs(dx) > min && Math.abs(dx) > Math.abs(dy)) { want(dx < 0 ? 'left' : 'right'); swipe.used = true; }
  else if (dy < -min && Math.abs(dy) > Math.abs(dx)) { want('jump'); swipe.used = true; }
});
canvas.addEventListener('pointerup', (e) => {
  if (swipe && e.pointerId === swipe.id && !swipe.used && controlling()) want('jump'); // a tap jumps
  swipe = null;
});
canvas.addEventListener('pointercancel', () => { swipe = null; });
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (phase === 'title' && (e.code === 'Space' || e.code === 'Enter')) { memory.size === 0 ? startTeach(false) : startWatch(); return; }
  if (phase === 'end' && (e.code === 'Space' || e.code === 'Enter')) { startWatch(); return; }
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') want('left');
  if (e.code === 'ArrowRight' || e.code === 'KeyD') want('right');
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') want('jump');
  if (e.code === 'KeyM') muted = !muted;
});

// ---------- simulation (fixed steps, same rules as the tests) ----------
let landed = false;
function physicsStep() {
  const speed = speedNow();
  let action;
  if (controlling()) {
    action = autopilot ? autopilot(cat, course, speed, fish, caught.set) : takeInput(cat);
    if (!possible(cat, action)) action = 'run';
    recorder.frame(features(cat, course, speed, fish, caught.set), action, time);
    if (action === 'jump') sfx('jump'); else if (action !== 'run') sfx('hop');
  } else {
    const d = memory.decide(features(cat, course, speed, fish, caught.set), (a) => possible(cat, a));
    action = d.action;
    if (action !== 'run' && possible(cat, action)) {
      thought = { action, life: 0.6 };
      flash[action === 'jump' ? 'jump' : 'dodge'] = 0.4;
      sfx(action === 'jump' ? 'catJump' : 'catHop');
    }
  }
  snapshot();
  const wasInAir = cat.y > 0;
  step(cat, course, speed, action, DT);
  time += DT;
  if (wasInAir && cat.y === 0) landed = true;
  if (!cat.dead) for (const p of catchFish(cat, fish, caught.set)) {
    caught.list.push({ id: p.id, byCat: phase === 'watch' }); caught.set.add(p.id);
    flash.fish = 0.35; sfx('fish'); view3d.catchFx(p);
  }
}

function onCrash() {
  sfx('crash');
  failAt = cat.deadBy;
  queue.length = 0;
  if (phase === 'teach') {
    // a slip while teaching: rewind a moment and forget the slip
    beginRewind(90, true);
    return;
  }
  if (phase === 'rescue') { beginRewind(120, false, true); return; }
  crashes.push(cat.s);
  runOver = rescuesLeft === 0;
  if (!runOver) rescuesLeft--;
  phase = 'crashed'; phaseTimer = runOver ? 1.3 : 1.1;
}

function beginRewind(frames, teach, retryRescue = false) {
  const target = snaps[Math.max(0, snaps.length - frames)] || { cat: newCat(), time: 0, size: memory.size, caughtLen: 0 };
  rewindFrom = { cat: { ...cat }, time };
  rewindTo = { ...target, teach, retryRescue };
  phase = 'rewind'; phaseTimer = 0.7;
  sfx('rewind');
}

function endRewind() {
  cat = { ...rewindTo.cat, dead: false, deadBy: null };
  time = rewindTo.time;
  snaps = [];
  queue.length = 0;
  resetCaught(rewindTo.caughtLen); // fish caught after the rewind point come back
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
  if (tip) { tip.life -= dt; if (tip.life <= 0) tip = null; }
  lessonTips();
  if (banner) { banner.life -= dt; if (banner.life <= 0) banner = null; }
  if (thought) { thought.life -= dt; if (thought.life <= 0) thought = null; }
  flash.jump = Math.max(0, flash.jump - dt); flash.dodge = Math.max(0, flash.dodge - dt); flash.fish = Math.max(0, flash.fish - dt);
  if (shareMsg) { shareMsg.life -= dt; if (shareMsg.life <= 0) shareMsg = null; }

  if (phase === 'teach' || phase === 'watch' || phase === 'rescue') {
    acc += dt;
    while (acc >= DT) {
      acc -= DT;
      physicsStep();
      if (cat.dead) { onCrash(); acc = 0; break; }
      if (phase === 'teach' && cat.s > courseEnd(course)) {
        recorder.flushAll(); memory.lessons++; persist();
        phase = 'toWatch'; phaseTimer = 1.4; sfx('learned');
        break;
      }
      if (phase === 'watch' && cat.s > courseEnd(course)) { finishRun(true); break; }
      if (phase === 'rescue' && cat.s - CAT_LEN / 2 > rowEnd(failAt) + 2) {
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

// ---------- drawing the HUD ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, size, color = INK, align = 'center', weight = '800') {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function button(id, x, y, w, h, label, primary = true, size = 22) {
  buttons.push({ id, x, y, w, h });
  roundRect(x, y, w, h, 10);
  ctx.fillStyle = primary ? INK : 'rgba(255,255,255,0.6)'; ctx.fill();
  if (!primary) { ctx.strokeStyle = 'rgba(21,21,21,0.35)'; ctx.lineWidth = 2; ctx.stroke(); }
  text(label, x + w / 2, y + h / 2 + 1, size, primary ? '#ffffff' : INK);
}

// arrows: dir 'up' | 'left' | 'right'
function arrow(x, y, dir, color, s) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(dir === 'up' ? 0 : dir === 'left' ? -Math.PI / 2 : Math.PI / 2);
  ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(0, -s); ctx.lineTo(s, -s * 0.05); ctx.lineTo(s * 0.4, -s * 0.05); ctx.lineTo(s * 0.4, s);
  ctx.lineTo(-s * 0.4, s); ctx.lineTo(-s * 0.4, -s * 0.05); ctx.lineTo(-s, -s * 0.05); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function heart(x, y, s, color) {
  ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(x, y + s * 0.8); ctx.bezierCurveTo(x - s * 1.4, y - s * 0.2, x - s * 0.6, y - s * 1.2, x, y - s * 0.4);
  ctx.bezierCurveTo(x + s * 0.6, y - s * 1.2, x + s * 1.4, y - s * 0.2, x, y + s * 0.8); ctx.fill();
}
const catScreen = (c, up = 1.4) => { const p = view3d.project(c.x, c.y + up, 0); return { x: p.x / scale, y: p.y / scale }; };

// A thought bubble above the cat: which memory it just used.
function drawThought(c) {
  if (!thought) return;
  const a = Math.min(1, thought.life * 4);
  const p = catScreen(c, 1.0);
  const x = p.x + 44, y = p.y - 16;
  ctx.save(); ctx.globalAlpha = a;
  ctx.shadowColor = 'rgba(0,0,0,0.15)'; ctx.shadowBlur = 8;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x - 18, y + 25, 5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x - 25, y + 36, 3, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  if (thought.action === 'got') heart(x, y + 2, 11, RED);
  else arrow(x, y, thought.action === 'jump' ? 'up' : thought.action, TEAL, 12);
  ctx.restore();
}

function fishIcon(x, y, s, color = TEAL) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(x, y, s, s * 0.58, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + s * 0.8, y); ctx.lineTo(x + s * 1.6, y - s * 0.6); ctx.lineTo(x + s * 1.6, y + s * 0.6); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x - s * 0.45, y - s * 0.1, s * 0.16, 0, Math.PI * 2); ctx.fill();
}
function fishCounter(n, y, label) {
  const pop = 1 + flash.fish * 1.2;
  ctx.save(); ctx.translate(W / 2 - 22, y); ctx.scale(pop, pop); fishIcon(0, 0, 8); ctx.restore();
  text(`${n}`, W / 2 - 4, y + 1, 18, INK, 'left');
  if (label) text(label, W / 2 + 24, y + 1, 12, SUB, 'left', '600');
}

function pill(x, y, w, h) { ctx.fillStyle = 'rgba(255,255,255,0.72)'; roundRect(x, y, w, h, h / 2); ctx.fill(); }
function drawHUD() {
  // light pills behind the HUD, so it stays readable when a black block passes behind it
  if (phase !== 'toWatch') {
    if (controlling()) pill(14, 16, 150, 34);
    else if (phase === 'watch' || phase === 'crashed' || phase === 'rewind') pill(14, 16, 168, 64);
    pill(W / 2 - 112, 12, 224, phase === 'teach' ? 70 : 78);
    pill(W - 166, 14, 152, 56);
  }
  // top-left: who is in control
  if (controlling()) {
    const on = Math.floor(performance.now() / 400) % 2 === 0;
    ctx.fillStyle = on ? RED : 'rgba(214,69,65,0.35)'; ctx.beginPath(); ctx.arc(30, 32, 9, 0, Math.PI * 2); ctx.fill();
    text('TEACHING', 48, 33, 17, INK, 'left');
  } else if (phase === 'watch' || phase === 'crashed' || phase === 'rewind') {
    ctx.fillStyle = TEAL; ctx.beginPath(); ctx.ellipse(31, 32, 12, 7.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(31, 32, 3.8, 0, Math.PI * 2); ctx.fill();
    text('ON ITS OWN', 52, 33, 17, INK, 'left');
    for (let i = 0; i < 3; i++) heart(36 + i * 24, 64, 8.5, i < rescuesLeft ? RED : 'rgba(21,21,21,0.15)');
  }
  // top-centre: distance
  if (phase !== 'teach' && phase !== 'toWatch') {
    text(`${metres()} m`, W / 2, 32, 26, INK);
    const u = Math.min(1, cat.s / courseEnd(course));
    ctx.fillStyle = 'rgba(21,21,21,0.12)'; roundRect(W / 2 - 100, 52, 200, 5, 2.5); ctx.fill();
    ctx.fillStyle = TEAL; roundRect(W / 2 - 100, 52, Math.max(5, 200 * u), 5, 2.5); ctx.fill();
    fishCounter(fishByCat(), 76, phase === 'rescue' ? 'its own' : '');
  } else if (phase === 'teach') {
    const u = Math.min(1, cat.s / courseEnd(course));
    text('LESSON', W / 2, 30, 14, SUB, 'center', '700');
    ctx.fillStyle = 'rgba(21,21,21,0.12)'; roundRect(W / 2 - 100, 44, 200, 5, 2.5); ctx.fill();
    ctx.fillStyle = RED; roundRect(W / 2 - 100, 44, Math.max(5, 200 * u), 5, 2.5); ctx.fill();
    fishCounter(fishByYou(), 68, 'yours');
  }
  // top-right: what it has learned
  const sk = memory.skills;
  const fx = W - 150;
  ctx.save(); ctx.globalAlpha = Math.min(1, 0.75 + flash.jump); arrow(fx, 32, 'up', flash.jump ? TEAL : INK, 10); ctx.restore();
  text(`${sk.jump}`, fx + 16, 33, 19, INK, 'left');
  ctx.save(); ctx.globalAlpha = Math.min(1, 0.75 + flash.dodge);
  arrow(fx + 62, 32, 'left', flash.dodge ? TEAL : INK, 8); arrow(fx + 76, 32, 'right', flash.dodge ? TEAL : INK, 8); ctx.restore();
  text(`${sk.dodge}`, fx + 92, 33, 19, INK, 'left');
  text('learned from you', W - 22, 58, 11, SUB, 'right', '600');
  button('mute', W - 70, controlling() && W < 760 ? 74 : H - 46, 52, 30, muted ? 'SFX' : 'MUTE', false, 12);
}

// Control hints while you're teaching.
const touchFirst = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
function drawControls() {
  const y = H - 34;
  if (touchFirst) {
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; roundRect(W / 2 - 200, y - 20, 400, 40, 20); ctx.fill();
    arrow(W / 2 - 172, y, 'left', INK, 9); arrow(W / 2 - 152, y, 'right', INK, 9);
    text('swipe: lanes', W / 2 - 134, y + 1, 15, INK, 'left', '700');
    arrow(W / 2 + 24, y, 'up', INK, 9);
    text('swipe up or tap: jump', W / 2 + 40, y + 1, 15, INK, 'left', '700');
    return;
  }
  ctx.fillStyle = 'rgba(255,255,255,0.7)'; roundRect(W / 2 - 230, y - 20, 460, 40, 20); ctx.fill();
  arrow(W / 2 - 196, y, 'left', INK, 9); text('A', W / 2 - 176, y + 1, 15, INK);
  text('D', W / 2 - 146, y + 1, 15, INK); arrow(W / 2 - 126, y, 'right', INK, 9);
  text('lanes', W / 2 - 92, y + 1, 14, SUB, 'left', '600');
  arrow(W / 2 + 10, y, 'up', INK, 9); text('SPACE', W / 2 + 26, y + 1, 15, INK, 'left');
  text('jump', W / 2 + 88, y + 1, 14, SUB, 'left', '600');
  text('or swipe', W / 2 + 132, y + 1, 14, SUB, 'left', '600');
}

function overlay() { ctx.fillStyle = PANEL; ctx.fillRect(0, 0, W, H); }

function drawTitle() {
  overlay();
  const cy = H / 2;
  if (!view3d.ready) text('loading the cat…', W / 2, H - 28, 13, SUB, 'center', '600');
  text('COPYCAT', W / 2, cy - 150, 72, INK, 'center', '900');
  text('You teach. It runs.', W / 2, cy - 92, 24, TEAL, 'center', '700');
  if (memory.size === 0) {
    text('Show the cat how to run. Then it tries alone,', W / 2, cy - 44, 18, INK, 'center', '500');
    text('copying what you did in moments like this.', W / 2, cy - 18, 18, INK, 'center', '500');
    const hint = 'It copies everything, even whether you go for the fish.';
    ctx.font = `700 15px ${FONT}`;
    fishIcon(W / 2 - ctx.measureText(hint).width / 2 - 6, cy + 14, 8);
    text(hint, W / 2 + 14, cy + 15, 15, TEAL, 'center', '700');
    arrow(W / 2 - 150, cy + 62, 'left', INK, 12); arrow(W / 2 - 122, cy + 62, 'right', INK, 12);
    text('change lanes', W / 2 - 100, cy + 63, 18, INK, 'left', '700');
    arrow(W / 2 + 52, cy + 62, 'up', INK, 12); text('jump', W / 2 + 72, cy + 63, 18, INK, 'left', '700');
    text('A / D or arrow keys  ·  Space to jump  ·  or swipe', W / 2, cy + 98, 14, SUB, 'center', '600');
    text('TAP TO START', W / 2, cy + 152, 24, TEAL);
  } else {
    const sk = memory.skills;
    text(`It remembers ${sk.jump} jumps and ${sk.dodge} dodges you showed it.`, W / 2, cy - 40, 18, INK, 'center', '600');
    const todayBits = [];
    if (stats.starsToday) todayBits.push(`Today: ${'★'.repeat(stats.starsToday)}${'☆'.repeat(3 - stats.starsToday)}`);
    if (stats.fishToday) todayBits.push(`${stats.fishToday} fish`);
    if (!todayBits.length && stats.best) todayBits.push(`Best: ${stats.best} m`);
    todayBits.push(`Day ${streak} in a row`);
    text(todayBits.join('   ·   '), W / 2, cy - 12, 16, SUB, 'center', '600');
    const news = NEW_TODAY[Math.min(dayNumber, 4)];
    if (news) text(`New today: ${news}`, W / 2, cy + 18, 14, RED, 'center', '700');
    button('run', W / 2 - 150, cy + 48, 300, 60, 'LET IT RUN', true, 24);
    button('teachAgain', W / 2 - 150, cy + 122, 145, 40, 'teach more', false, 16);
    button('forget', W / 2 + 5, cy + 122, 145, 40, 'forget all', false, 16);
  }
}

// What changes from day to day (the cat has never been taught any of it).
const NEW_TODAY = { 2: 'squeeze walls from the start. It has never been taught them.', 3: 'holes in one lane. It has never seen them.', 4: 'squeeze walls and holes, from the start.' };
const TOMORROW = { 1: 'Tomorrow: a new course, and squeeze walls it has never been taught.', 2: 'Tomorrow: a new course, and holes it has never seen.' };

function star(x, y, r, on) {
  ctx.fillStyle = on ? TEAL : 'rgba(21,21,21,0.12)'; ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill();
}
// The run as ten squares: cleared on its own, crashed there, or never reached.
function segments(r) {
  return Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * r.end, b = ((i + 1) / 10) * r.end;
    if (r.crashes.some((x) => x >= a && x < b)) return 'crash';
    return r.finished || r.metres >= b ? 'clear' : 'none';
  });
}
function drawEnd() {
  overlay();
  const cy = H / 2;
  const r = lastRun;
  if (r.finished) {
    text("TODAY'S COURSE: CLEARED", W / 2, cy - 196, 24, TEAL);
    for (let i = 0; i < 3; i++) star(W / 2 - 76 + i * 76, cy - 144, 28, i < r.stars);
    text(r.lessons === 0 ? 'All on its own. Perfect.' : `It needed ${r.lessons} rescue lesson${r.lessons === 1 ? '' : 's'}. Fewer lessons, more stars.`, W / 2, cy - 92, 18, INK, 'center', '600');
  } else {
    text(`${r.metres} m`, W / 2, cy - 180, 72, INK, 'center', '900');
    text(r.newBest ? 'NEW BEST' : `best ${stats.best} m`, W / 2, cy - 128, 18, r.newBest ? TEAL : SUB);
    text('It ran out of rescues. It keeps everything you taught it, so run again.', W / 2, cy - 92, 16, INK, 'center', '600');
  }
  const fishLine = `It caught ${r.fish} of ${r.fishTotal} fish on its own${r.newFishBest ? '  ·  best today' : ''}`;
  ctx.font = `700 17px ${FONT}`;
  const fw = ctx.measureText(fishLine).width;
  fishIcon(W / 2 - fw / 2 - 6, cy - 58, 9);
  text(fishLine, W / 2 + 14, cy - 57, 17, INK, 'center', '700');
  // the run as ten squares
  segments(r).forEach((k, i) => {
    ctx.fillStyle = k === 'clear' ? TEAL : k === 'crash' ? RED : 'rgba(21,21,21,0.12)';
    roundRect(W / 2 - 129 + i * 26, cy - 34, 22, 14, 3); ctx.fill();
  });
  text(TOMORROW[dayNumber] || 'Tomorrow: a new course.', W / 2, cy + 6, 14, RED, 'center', '700');
  button('run', W / 2 - 150, cy + 30, 300, 58, 'RUN AGAIN', true, 24);
  button('teachAgain', W / 2 - 190, cy + 102, 120, 40, 'teach more', false, 15);
  button('share', W / 2 - 60, cy + 102, 120, 40, shareMsg ? shareMsg.text : 'share', false, 15);
  button('forget', W / 2 + 70, cy + 102, 120, 40, 'forget all', false, 15);
}

// ---------- sharing ----------
// A Wordle-style result: everyone runs the same course on the same day, so results compare.
const LAUNCH = '2026-11-28';
const GAME_URL = 'https://whenommmm.github.io/copycat/';
let shareMsg = null;
function shareText() {
  const r = lastRun;
  const stars = r.finished ? '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) : '☆☆☆';
  const strip = segments(r).map((k) => (k === 'clear' ? '🟩' : k === 'crash' ? '🟥' : '⬜')).join('');
  return `Copycat #${daysBetween(LAUNCH, today()) + 1} ${stars}\n🐟 ${r.fish}/${r.fishTotal} · ${r.metres} m · ${r.lessons} rescue${r.lessons === 1 ? '' : 's'}\n${strip}\n${GAME_URL}`;
}
async function share() {
  const t = shareText();
  try {
    if (touchFirst && navigator.share) { await navigator.share({ text: t }); shareMsg = { text: 'shared ✓', life: 2.5 }; return; }
    await navigator.clipboard.writeText(t);
  } catch (e) {
    const ta = Object.assign(document.createElement('textarea'), { value: t });
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e2) { /* nothing more to try */ }
    ta.remove();
  }
  shareMsg = { text: 'copied ✓', life: 2.5 };
}

function drawConfirm() {
  overlay();
  const cy = H / 2;
  text('Forget everything?', W / 2, cy - 70, 34, INK);
  text('The cat forgets all your lessons and your best distance.', W / 2, cy - 24, 17, SUB, 'center', '600');
  button('forgetYes', W / 2 - 220, cy + 20, 200, 54, 'FORGET', true, 20);
  button('forgetNo', W / 2 + 20, cy + 20, 200, 54, 'KEEP IT', false, 20);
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
    const A = rewindFrom.cat, B = rewindTo.cat;
    view = { ...B, s: A.s + (B.s - A.s) * e, x: A.x + (B.x - A.x) * e, y: A.y + (B.y - A.y) * e, dead: false };
  }
  const mode = phase === 'crashed' ? 'crashed' : phase === 'rewind' ? 'rewind' : (phase === 'teach' || phase === 'watch' || phase === 'rescue') ? 'run' : phase === 'toWatch' ? 'run' : 'idle';
  view3d.render(view, { mode, speed: speedNow(), thinking: phase === 'watch' || phase === 'crashed', dt, taken: caught.set });
  if (landed) { view3d.puff(cat.x); landed = false; }

  ctx.clearRect(0, 0, W, H);
  if (phase === 'watch') drawThought(view);
  if (phase === 'crashed') {
    const p = catScreen(view, 1.2);
    ctx.font = `900 34px ${FONT}`; ctx.lineWidth = 6; ctx.strokeStyle = '#ffffff'; ctx.lineJoin = 'round'; ctx.textAlign = 'center';
    ctx.strokeText('?!', p.x, p.y - 10);
    text('?!', p.x, p.y - 10, 34, INK, 'center', '900');
  }
  if (phase === 'rewind') {
    ctx.fillStyle = 'rgba(62,140,154,0.14)'; ctx.fillRect(0, 0, W, H);
    for (let y = (now / 6) % 12; y < H; y += 12) { ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, y, W, 3); }
    text('◀◀', W / 2, H / 2 - 60, 56, 'rgba(21,21,21,0.7)');
  }
  if (phase !== 'title' && phase !== 'confirmForget') drawHUD();
  if (controlling()) drawControls();
  if (phase === 'toWatch') { overlay(); text('LESSON LEARNED', W / 2, H / 2 - 20, 46, INK, 'center', '900'); text('now it runs alone', W / 2, H / 2 + 28, 20, TEAL, 'center', '700'); }
  if (banner) { ctx.globalAlpha = Math.min(1, banner.life * 2); text(banner.text, W / 2, H * 0.28, 38, INK, 'center', '900'); ctx.globalAlpha = 1; }
  if (tip && !banner && controlling()) {
    ctx.globalAlpha = Math.min(1, tip.life * 3);
    ctx.font = `700 17px ${FONT}`;
    const tw = Math.min(W - 40, ctx.measureText(tip.text).width + 40);
    ctx.fillStyle = INK; roundRect(W / 2 - tw / 2, H * 0.24, tw, 38, 19); ctx.fill();
    text(tip.text, W / 2, H * 0.24 + 20, 17, '#ffffff', 'center', '700');
    ctx.globalAlpha = 1;
  }
  if (phase === 'title') drawTitle();
  if (phase === 'end') drawEnd();
  if (phase === 'confirmForget') drawConfirm();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
document.getElementById('loading')?.remove();

window.__copycat = { get phase() { return phase; }, get metres() { return metres(); }, get memory() { return memory; }, get rescuesLeft() { return rescuesLeft; }, get cat() { return cat; }, get catLoaded() { return !!view3d.ready; }, get debugSize() { return view3d.debugSize; }, get fish() { return { byCat: fishByCat(), byYou: fishByYou(), total: fish.length }; }, get lastRun() { return lastRun; }, shareText: () => shareText(), get day() { return dayNumber; }, get course() { return course; } };
if (new URLSearchParams(location.search).has('debug')) window.__view3d = view3d;
