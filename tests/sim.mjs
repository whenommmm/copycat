// Scripted teachers show the cat the lesson course, then the cat runs a course on its own.
// Run: node tests/sim.mjs
import { newCat, step, features, possible, teachCourse, runCourse, runSpeed, courseEnd, rowEnd, CAT_LEN, TEACH_SPEED } from '../js/world.js';
import { Memory, Recorder } from '../js/brain.js';
import { teacher } from '../js/teacher.js';

export { teacher };
const DT = 1 / 60;
const record = (rec, cat, course, speed, action, time) => rec.frame(features(cat, course, speed), possible(cat, action) ? action : 'run', time);

// Play a course under a controller, recording if a recorder is given.
export function play(course, control, { recorder = null, speedAt = () => TEACH_SPEED, maxSeconds = 150 } = {}) {
  const cat = newCat();
  const end = courseEnd(course);
  let time = 0;
  while (!cat.dead && time < maxSeconds && cat.s < end) {
    const speed = speedAt(time);
    const action = control(cat, course, speed);
    if (recorder) record(recorder, cat, course, speed, action, time);
    step(cat, course, speed, action, DT);
    time += DT;
  }
  recorder?.flushAll();
  return { metres: Math.round(cat.s), dead: cat.dead, by: cat.deadBy ? (cat.deadBy.kind === 'gap' ? 'gap' : cat.deadBy.lanes.map((c) => c || '-').join('/')) : null, time };
}

export function clone(memory) {
  return (cat, course, speed) => memory.decide(features(cat, course, speed), (a) => possible(cat, a)).action;
}

export function teachAndRun(teacherFn, runSeed = 7) {
  const memory = new Memory();
  const rec = new Recorder(memory);
  const taught = play(teachCourse(), teacherFn, { recorder: rec });
  const run = play(runCourse(runSeed), clone(memory), { speedAt: runSpeed });
  return { taughtOk: !taught.dead, memories: memory.size, skills: memory.skills, run };
}

// The full game loop: the cat runs alone; when it crashes, time rewinds 2 s and the teacher
// shows it that stretch (recorded as a lesson); then the cat carries on alone.
export function runWithRescues(teacherFn, seed, maxRescues = 3, { day = 1 } = {}) {
  const memory = new Memory();
  const rec = new Recorder(memory);
  play(teachCourse(), teacherFn, { recorder: rec });
  const course = runCourse(seed, { day });
  const end = courseEnd(course);
  const cat = newCat();
  const snaps = [];
  let time = 0, rescues = 0;
  const brain = clone(memory);
  while (time < 150 && cat.s < end) {
    snaps.push({ ...cat, time }); if (snaps.length > 180) snaps.shift();
    const speed = runSpeed(time);
    step(cat, course, speed, brain(cat, course, speed), DT);
    time += DT;
    if (!cat.dead) continue;
    if (rescues === maxRescues) break;
    rescues++;
    const failAt = cat.deadBy;
    const back = snaps[Math.max(0, snaps.length - 120)];
    Object.assign(cat, back, { dead: false, deadBy: null }); time = back.time; snaps.length = 0;
    while (cat.s - CAT_LEN / 2 < rowEnd(failAt) + 2) {
      const sp = runSpeed(time);
      const action = teacherFn(cat, course, sp);
      record(rec, cat, course, sp, action, time);
      step(cat, course, sp, action, DT); time += DT;
      if (cat.dead) break;
    }
    rec.flushAll();
    if (cat.dead) break;
  }
  return { metres: Math.round(cat.s), rescues, finished: !cat.dead && cat.s >= end };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log('perfect teacher on teach course:', play(teachCourse(), teacher(0)));
  for (const s of [7, 8, 9]) console.log(`perfect teacher on run course ${s}:`, play(runCourse(s), teacher(0), { speedAt: runSpeed }), 'day 2:', play(runCourse(s, { day: 2 }), teacher(0), { speedAt: runSpeed }).dead ? 'DIED' : 'ok');
  for (const [name, t] of [['good teacher', () => teacher(0)], ['jumper', () => teacher(0, 1, { prefersJumping: true })], ['slightly sloppy', () => teacher(0.08, 3)], ['very sloppy', () => teacher(0.25, 5)]]) {
    const results = [7, 8, 9, 10, 11].map((s) => teachAndRun(t(), s));
    console.log(name, `(skills ${JSON.stringify(results[0].skills)}, ${results[0].memories} memories) clone runs (m):`, results.map((r) => `${r.run.metres}${r.run.dead ? ' x ' + r.run.by : ' ✓'}`).join(', '));
  }
  console.log('untaught cat:', [7, 8, 9, 10, 11].map((s) => play(runCourse(s), clone(new Memory()), { speedAt: runSpeed }).metres).join(', '));
  for (const [name, t] of [['good teacher', () => teacher(0)], ['slightly sloppy', () => teacher(0.08, 3)]]) {
    const r = [7, 8, 9, 10, 11, 12, 13, 14].map((s) => runWithRescues(t(), s));
    console.log(name, 'with up to 3 rescues:', r.map((x) => `${x.metres}m/${x.rescues}r${x.finished ? '✓' : ''}`).join('  '));
    const r2 = [7, 8, 9, 10, 11, 12, 13, 14].map((s) => runWithRescues(t(), s, 3, { day: 2 }));
    console.log(name, 'day 2 (squeezes from the start):', r2.map((x) => `${x.metres}m/${x.rescues}r${x.finished ? '✓' : ''}`).join('  '));
  }
}
