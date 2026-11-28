// Copycat's world: three lanes, the cat's physics, collisions, and what the cat "sees".
// Pure functions and plain objects, so the browser game and the test simulations share one set of rules.
// Units are metres and seconds. The cat runs forward along the track; s is how far it has gone.

export const LANES = 3;
export const LANE_W = 1.8;                 // metres between lane centres
export const laneX = (lane) => (lane - 1) * LANE_W;
export const CAT_LEN = 0.9;                // nose to tail, along the track
export const CAT_HALF_W = 0.3;
export const GRAVITY = 33;
export const JUMP_V = 10.3;                // about 0.62 s in the air, about 1.6 m high
export const SWITCH_TIME = 0.14;           // seconds to hop to the next lane

// What's on the track. Each row sits across all three lanes:
//   { s, kind: 'blocks', lanes: [null | 'low' | 'tall', x3] }   low: jump it or dodge it; tall: dodge it
//   { s, kind: 'gap' }                                           a hole across the road: jump it
export const BLOCK = { low: { h: 0.75, w: 1.5 }, tall: { h: 2.4, w: 1.5 } };
export const BLOCK_D = 0.9;                // block depth along the track
export const GAP_LEN = 3.0;
export const rowEnd = (r) => r.s + (r.kind === 'gap' ? GAP_LEN : BLOCK_D);

export const ACTIONS = ['run', 'left', 'right', 'jump'];

export function newCat() {
  return { s: 0, y: 0, vy: 0, lane: 1, from: 1, switchT: 1, x: 0, dead: false, deadBy: null };
}

// Can the cat do this right now? (No jumping in mid-air, no hopping off the road or mid-hop.)
export function possible(cat, action) {
  if (action === 'jump') return cat.y === 0;
  if (action === 'left') return cat.switchT >= 1 && cat.lane > 0;
  if (action === 'right') return cat.switchT >= 1 && cat.lane < LANES - 1;
  return true;
}

// Advance the world by dt. action is one of ACTIONS (an impossible one does nothing).
export function step(cat, course, speed, action, dt) {
  if (cat.dead) return cat;
  cat.s += speed * dt;
  if (possible(cat, action)) {
    if (action === 'left' || action === 'right') { cat.from = cat.lane; cat.lane += action === 'left' ? -1 : 1; cat.switchT = 0; }
    if (action === 'jump') cat.vy = JUMP_V;
  }
  if (cat.switchT < 1) cat.switchT = Math.min(1, cat.switchT + dt / SWITCH_TIME);
  const u = cat.switchT, e = u * u * (3 - 2 * u);
  cat.x = laneX(cat.from) + (laneX(cat.lane) - laneX(cat.from)) * e;
  if (cat.y > 0 || cat.vy > 0) {
    cat.vy -= GRAVITY * dt;
    cat.y = Math.max(0, cat.y + cat.vy * dt);
    if (cat.y === 0) cat.vy = 0;
  }
  const front = cat.s + CAT_LEN / 2, back = cat.s - CAT_LEN / 2;
  for (const r of course) {
    if (r.s > front + 0.5) break; // course is sorted by s
    if (rowEnd(r) < back) continue;
    if (r.kind === 'gap') {
      // falls in if it is on the ground with its middle over the hole
      if (cat.y === 0 && cat.s - 0.2 >= r.s && cat.s + 0.2 <= r.s + GAP_LEN) { cat.dead = true; cat.deadBy = r; }
      continue;
    }
    if (!(front > r.s && back < r.s + BLOCK_D)) continue;
    r.lanes.forEach((type, l) => {
      if (!type || cat.dead) return;
      const b = BLOCK[type];
      if (Math.abs(cat.x - laneX(l)) < CAT_HALF_W + b.w / 2 && cat.y < b.h) { cat.dead = true; cat.deadBy = r; }
    });
  }
  return cat;
}

// The next rows the cat hasn't cleared yet.
export function rowsAhead(cat, course, n = 2) {
  const out = [];
  for (const r of course) {
    if (rowEnd(r) < cat.s - CAT_LEN / 2) continue;
    out.push(r);
    if (out.length === n) break;
  }
  return out;
}

// What the cat "sees", relative to the lane it is in (or hopping to): whether it's in the air, and
// for each of the next two rows: time until it gets there (so a lesson taught at one speed still
// works at another), what is in its own lane (low block, tall block or hole), and how blocked the
// lanes to its left and right are (0 open, 0.5 a low block, 1 a tall block, a hole or no road).
export const HORIZON = 1.6; // seconds ahead it pays attention to
export function features(cat, course, speed) {
  const front = cat.s + CAT_LEN / 2;
  const ahead = rowsAhead(cat, course, 2);
  const lane = cat.lane;
  const f = [cat.y > 0 ? 1 : 0];
  for (let i = 0; i < 2; i++) {
    const r = ahead[i];
    const t = r ? (r.s - front) / speed : HORIZON;
    const visible = r && t < HORIZON;
    const own = visible ? (r.kind === 'gap' ? 'gap' : r.lanes[lane]) : null;
    f.push(visible ? Math.max(-0.5, t) : HORIZON, own === 'low' ? 1 : 0, own === 'tall' ? 1 : 0, own === 'gap' ? 1 : 0);
    for (const d of [-1, 1]) {
      const l = lane + d;
      if (l < 0 || l >= LANES) f.push(1);
      else if (!visible) f.push(0);
      else if (r.kind === 'gap') f.push(1);
      else f.push(r.lanes[l] === 'low' ? 0.5 : r.lanes[l] === 'tall' ? 1 : 0);
    }
  }
  return f; // [air, t1, ownLow, ownTall, ownGap, left, right, t2, ownLow2, ownTall2, ownGap2, left2, right2]
}
export const T1 = 1; // index of t1 in the features

// A small seeded random generator, so a day's course is the same for everyone.
export function seededRandom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The lesson course: every situation at an easy pace. Every row leaves a lane open or can be jumped.
export const TEACH_SPEED = 9;
const _ = null, L = 'low', T = 'tall', GAP = 'gap';
const TEACH_ROWS = [
  [_, L, _], [_, T, _], GAP, [T, T, _], [L, _, _], [L, L, L], [_, T, T], [_, L, _], [T, _, T], GAP,
  [L, T, _], [_, _, L], [T, _, _], [_, T, L], [L, L, L], [_, L, _], [T, T, _], GAP, [_, T, T],
];
export function teachCourse() {
  let s = 30;
  return TEACH_ROWS.map((cells, i) => {
    const r = cells === GAP ? { s, kind: 'gap', id: `t${i}` } : { s, kind: 'blocks', lanes: cells, id: `t${i}` };
    s = rowEnd(r) + (1.3 + (i % 3) * 0.12) * TEACH_SPEED;
    return r;
  });
}

// A run course: rows spaced by time, so faster sections stay fair.
export function runSpeed(seconds) {
  return Math.min(15, 9.5 + seconds * 0.1);
}
// It gets harder as it goes: close rows after 20 s, and squeeze walls (two tall blocks and one
// low one, so the only way through is to jump in the right lane; never in the lesson) after 40 s,
// or from the start once you've played on an earlier day.
export function runCourse(seed, { count = 42, day = 1 } = {}) { // about a minute
  const rnd = seededRandom(seed);
  const rows = [];
  let s = 40, t = 0;
  for (let i = 0; i < count; i++) {
    const id = `r${i}`;
    const squeezeOk = day >= 2 || t > 40;
    const r = rnd();
    let row;
    if (squeezeOk && r < 0.16) {
      const lanes = [T, T, T]; lanes[Math.floor(rnd() * 3)] = L;
      row = { s, kind: 'blocks', lanes, id };
    } else if (r < 0.34) { // one block
      const lanes = [_, _, _]; lanes[Math.floor(rnd() * 3)] = rnd() < 0.45 ? L : T;
      row = { s, kind: 'blocks', lanes, id };
    } else if (r < 0.58) { // two blocks, one lane open
      const open = Math.floor(rnd() * 3);
      const lanes = [T, T, T]; lanes[open] = _;
      if (rnd() < 0.35) lanes[(open + 1 + Math.floor(rnd() * 2)) % 3] = L; // sometimes one of them is low
      row = { s, kind: 'blocks', lanes, id };
    } else if (r < 0.7) {
      row = { s, kind: 'blocks', lanes: [L, L, L], id };
    } else if (r < 0.85) {
      row = { s, kind: 'gap', id };
    } else { // a tall and a low, one lane open
      const lanes = [_, _, _]; const a = Math.floor(rnd() * 3); const b = (a + 1 + Math.floor(rnd() * 2)) % 3;
      lanes[a] = T; lanes[b] = L;
      row = { s, kind: 'blocks', lanes, id };
    }
    rows.push(row);
    const speed = runSpeed(t);
    const close = t > 20 && rnd() < 0.3;
    const gapTime = close ? 0.8 + rnd() * 0.1 : 1.1 + rnd() * 0.7;
    const len = rowEnd(row) - row.s;
    s += len + gapTime * speed;
    t += gapTime + len / speed;
  }
  return rows;
}
export const courseEnd = (course) => rowEnd(course[course.length - 1]) + 15;
