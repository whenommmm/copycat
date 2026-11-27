// Scripted teachers show the cat the lesson course, then the cat runs a course on its own.
// Run: node tests/sim.mjs
import { newCat, step, features, teachCourse, runCourse, runSpeed, TEACH_SPEED, SHAPES, PX_PER_M, CAT_X, CAT_W, seededRandom } from '../js/world.js';
import { Memory, Recorder } from '../js/brain.js';

const DT = 1 / 60;

// A teacher: jumps boxes and gaps, ducks birds. "Sloppy" jitters its timing.
export function teacher(jitter = 0, seed = 1) {
  const rnd = seededRandom(seed);
  let plan = null;
  return (cat, course, speed) => {
    const f = features(cat, course, speed);
    const t = f[0];
    const type = f[1] ? 'box' : f[2] ? 'bird' : f[3] ? 'gap' : f[4] ? 'tall' : null;
    if (!plan || plan.used) plan = { j: (rnd() - 0.5) * jitter, used: false };
    if (type === 'box' && t < 0.17 + plan.j && cat.y === 0) { plan.used = true; return { jump: true, duck: false }; }
    if (type === 'gap' && t < 0.06 + plan.j && cat.y === 0) { plan.used = true; return { jump: true, duck: false }; }
    if (type === 'tall' && t < 0.2 + plan.j && cat.y === 0) { plan.used = true; return { jump: true, duck: false }; }
    if (type === 'bird' && t < 0.3 && t > -0.4) return { jump: false, duck: true };
    return { jump: false, duck: false };
  };
}

// Play a course under a controller, recording if a recorder is given. Returns metres reached.
export function play(course, control, { recorder = null, speedAt = () => TEACH_SPEED, maxSeconds = 120 } = {}) {
  const cat = newCat();
  let time = 0;
  while (!cat.dead && time < maxSeconds) {
    const speed = speedAt(time);
    const input = control(cat, course, speed);
    if (recorder && (cat.y === 0)) recorder.frame(features(cat, course, speed), input.jump ? 'jump' : input.duck ? 'duck' : 'run', time);
    step(cat, course, speed, input, DT);
    time += DT;
    if (cat.s > course[course.length - 1].x + 400) break;
  }
  recorder?.flushAll();
  return { metres: Math.round(cat.s / PX_PER_M), dead: cat.dead, by: cat.deadBy?.type, time };
}

export function clone(memory) {
  return (cat, course, speed) => {
    const { action } = memory.decide(features(cat, course, speed));
    return { jump: action === 'jump', duck: action === 'duck' };
  };
}

export function teachAndRun(teacherFn, runSeed = 7) {
  const memory = new Memory();
  const rec = new Recorder(memory);
  const taught = play(teachCourse(), teacherFn, { recorder: rec });
  const run = play(runCourse(runSeed), clone(memory), { speedAt: runSpeed });
  return { taughtOk: !taught.dead, memories: memory.size, skills: memory.skills, run };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log('perfect teacher on teach course:', play(teachCourse(), teacher(0)));
  console.log('perfect teacher on a run course:', play(runCourse(7), teacher(0), { speedAt: runSpeed }));
  for (const [name, t] of [['good teacher', teacher(0)], ['slightly sloppy', teacher(0.08, 3)], ['very sloppy', teacher(0.25, 5)]]) {
    const results = [7, 8, 9, 10, 11].map((s) => teachAndRun(t, s).run);
    console.log(name, 'clone runs (m):', results.map((r) => `${r.metres}${r.dead ? ' x ' + r.by : ' ✓'}`).join(', '));
  }
  const blank = play(runCourse(7), clone(new Memory()), { speedAt: runSpeed });
  console.log('untaught cat:', blank);
}

// The full game loop: the cat runs alone; when it crashes, time rewinds 2 s and the teacher
// shows it that stretch (recorded as a lesson); then the cat carries on alone.
export function runWithRescues(teacherFn, seed, maxRescues = 3) {
  const memory = new Memory();
  const rec = new Recorder(memory);
  play(teachCourse(), teacherFn, { recorder: rec });
  const course = runCourse(seed);
  const cat = newCat();
  const snaps = [];
  let time = 0, rescues = 0, frames = 0;
  const brain = clone(memory);
  while (time < 120) {
    snaps.push({ ...cat, time }); if (snaps.length > 180) snaps.shift();
    const speed = runSpeed(time);
    step(cat, course, speed, brain(cat, course, speed), DT);
    time += DT; frames++;
    if (cat.s > course[course.length - 1].x + 400) break;
    if (!cat.dead) continue;
    if (rescues === maxRescues) break;
    rescues++;
    const failAt = cat.deadBy;
    const back = snaps[Math.max(0, snaps.length - 120)];
    Object.assign(cat, back, { dead: false, deadBy: null }); time = back.time; snaps.length = 0;
    while (cat.s + CAT_X < failAt.x + SHAPES[failAt.type].w + 60) {
      const sp = runSpeed(time);
      const input = teacherFn(cat, course, sp);
      if (cat.y === 0) rec.frame(features(cat, course, sp), input.jump ? 'jump' : input.duck ? 'duck' : 'run', time);
      step(cat, course, sp, input, DT); time += DT;
      if (cat.dead) break;
    }
    rec.flushAll();
    if (cat.dead) break;
  }
  return { metres: Math.round(cat.s / PX_PER_M), rescues, finished: !cat.dead };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [name, t] of [['good teacher', teacher(0)], ['slightly sloppy', teacher(0.08, 3)]]) {
    const r = [7, 8, 9, 10, 11, 12, 13, 14].map((s) => runWithRescues(t, s));
    console.log(name, 'with up to 3 rescues:', r.map((x) => `${x.metres}m/${x.rescues}r${x.finished ? '✓' : ''}`).join('  '));
  }
}
