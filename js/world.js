// Copycat's world: the course, the cat's physics, collisions, and what the cat "sees".
// Pure functions and plain objects, so the browser game and the test simulations share one set of rules.

export const GROUND = 440;     // y of the ground line (screen pixels, 960 x 540 canvas)
export const CAT_X = 200;      // where the cat sits on screen; the world scrolls past it
export const CAT_W = 44;
export const CAT_H = 50;
export const DUCK_H = 24;
export const GRAVITY = 2600;
export const JUMP_V = 860;     // about 0.66 s in the air, about 140 px high
export const PX_PER_M = 40;

// Obstacle shapes, relative to the ground.
//   box:  jump over it
//   bird: duck under it (or jump very high)
//   gap:  jump across it
//   tall: a tall crate; jump early (never in the lesson course, so the cat has to be taught it)
export const SHAPES = {
  box: { w: 40, top: 54, bottom: 0 },
  bird: { w: 46, top: 84, bottom: 34 },
  gap: { w: 96 },
  tall: { w: 34, top: 96, bottom: 0 },
};
export const TYPES = ['box', 'bird', 'gap', 'tall'];

export function newCat() {
  return { s: 0, y: 0, vy: 0, ducking: false, dead: false, deadBy: null };
}

export function catBox(cat) {
  const h = cat.ducking && cat.y === 0 ? DUCK_H : CAT_H;
  return { left: cat.s + CAT_X, right: cat.s + CAT_X + CAT_W, bottom: cat.y, top: cat.y + h };
}

// Advance the world by dt. input = { jump: bool (pressed this step), duck: bool (held) }.
export function step(cat, course, speed, input, dt) {
  if (cat.dead) return cat;
  cat.s += speed * dt;
  if (input.jump && cat.y === 0) cat.vy = JUMP_V;
  cat.ducking = !!input.duck && cat.y === 0;
  if (cat.y > 0 || cat.vy > 0) {
    cat.vy -= GRAVITY * dt;
    cat.y = Math.max(0, cat.y + cat.vy * dt);
    if (cat.y === 0) cat.vy = 0;
  }
  const b = catBox(cat);
  for (const o of course) {
    const shape = SHAPES[o.type];
    if (o.x > b.right + 10) break; // course is sorted by x
    if (o.x + shape.w < b.left) continue;
    if (o.type === 'gap') {
      const footL = b.left + 10, footR = b.right - 10;
      if (cat.y === 0 && footL >= o.x && footR <= o.x + shape.w) { cat.dead = true; cat.deadBy = o; }
    } else {
      const overlapX = b.right > o.x && b.left < o.x + shape.w;
      const overlapY = b.top > shape.bottom && b.bottom < shape.top;
      if (overlapX && overlapY) { cat.dead = true; cat.deadBy = o; }
    }
  }
  return cat;
}

// What the cat "sees": the next two obstacles, as time until it reaches them
// (so a lesson taught at one speed still makes sense at another) and what they are.
export const HORIZON = 1.6; // seconds ahead it pays attention to
export function features(cat, course, speed) {
  const front = cat.s + CAT_X + CAT_W;
  const ahead = [];
  for (const o of course) {
    if (o.x + SHAPES[o.type].w < cat.s + CAT_X) continue;
    ahead.push(o);
    if (ahead.length === 2) break;
  }
  const f = [];
  for (let i = 0; i < 2; i++) {
    const o = ahead[i];
    const t = o ? (o.x - front) / speed : HORIZON;
    const visible = o && t < HORIZON;
    f.push(visible ? Math.max(-0.4, t) : HORIZON);
    for (const type of TYPES) f.push(visible && o.type === type ? 1 : 0);
  }
  return f; // [t1, box1, bird1, gap1, tall1, t2, box2, bird2, gap2, tall2]
}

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

// The lesson course: every obstacle type, twice or more, at an easy pace.
export const TEACH_SPEED = 330;
export function teachCourse() {
  const seq = ['box', 'box', 'gap', 'bird', 'box', 'gap', 'bird', 'box', 'bird', 'gap', 'box'];
  let x = 900;
  return seq.map((type, i) => {
    const o = { type, x, id: `t${i}` };
    x += 470 + (i % 3) * 60;
    return o;
  });
}

// A run course: obstacles spaced by time, so faster sections stay fair.
export function runSpeed(seconds) {
  return Math.min(560, 340 + seconds * 6);
}
// It gets harder as it goes: close pairs after 25 s, and tall crates (never in the lesson)
// after 45 s, or from the start once you've played on an earlier day.
export function runCourse(seed, { count = 48, day = 1 } = {}) { // 48 obstacles: about a minute
  const rnd = seededRandom(seed);
  const course = [];
  let x = 1000;
  let t = 0;
  for (let i = 0; i < count; i++) {
    const r = rnd();
    const tallOk = day >= 2 || t > 45;
    let type = r < 0.42 ? 'box' : r < 0.7 ? 'gap' : 'bird';
    if (tallOk && rnd() < 0.18) type = 'tall';
    course.push({ type, x, id: `r${i}` });
    const speed = runSpeed(t);
    const close = t > 25 && rnd() < 0.3;
    const gapTime = close ? 0.62 + rnd() * 0.12 : 1.05 + rnd() * 0.8;
    x += SHAPES[type].w + gapTime * speed;
    t += gapTime;
  }
  return course;
}
