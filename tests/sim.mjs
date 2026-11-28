// Scripted teachers show the cat the lesson course, then the cat runs a course on its own.
// Run: node tests/sim.mjs
import { newCat, step, features, possible, catchFish, makeFish, teachCourse, runCourse, runSpeed, courseEnd, rowEnd, CAT_LEN, TEACH_SPEED } from '../js/world.js';
import { Memory, Recorder } from '../js/brain.js';
import { teacher } from '../js/teacher.js';

export { teacher };
const DT = 1 / 60;
export const LESSON_FISH = makeFish(teachCourse(), 1);
const record = (rec, cat, course, speed, action, time, fish, taken) => rec.frame(features(cat, course, speed, fish, taken), possible(cat, action) ? action : 'run', time);

// Play a course under a controller, recording if a recorder is given.
export function play(course, control, { recorder = null, speedAt = () => TEACH_SPEED, maxSeconds = 150, fish = [] } = {}) {
  const cat = newCat();
  const end = courseEnd(course);
  const taken = new Set();
  let time = 0;
  while (!cat.dead && time < maxSeconds && cat.s < end) {
    const speed = speedAt(time);
    const action = control(cat, course, speed, fish, taken);
    if (recorder) record(recorder, cat, course, speed, action, time, fish, taken);
    step(cat, course, speed, action, DT);
    for (const p of catchFish(cat, fish, taken)) taken.add(p.id);
    time += DT;
  }
  recorder?.flushAll();
  return { metres: Math.round(cat.s), dead: cat.dead, fish: taken.size, by: cat.deadBy ? (cat.deadBy.kind === 'gap' ? 'gap' : cat.deadBy.lanes.map((c) => c || '-').join('/')) : null, time };
}

export function clone(memory) {
  return (cat, course, speed, fish, taken) => memory.decide(features(cat, course, speed, fish, taken), (a) => possible(cat, a)).action;
}

export function teach(teacherFn) {
  const memory = new Memory();
  const taught = play(teachCourse(), teacherFn, { recorder: new Recorder(memory), fish: LESSON_FISH });
  return { memory, taught };
}

export function teachAndRun(teacherFn, runSeed = 7, { day = 1 } = {}) {
  const { memory, taught } = teach(teacherFn);
  const course = runCourse(runSeed, { day });
  const run = play(course, clone(memory), { speedAt: runSpeed, fish: makeFish(course, runSeed) });
  return { taughtOk: !taught.dead, lessonFish: taught.fish, memories: memory.size, skills: memory.skills, run };
}

// The full game loop: the cat runs alone; when it crashes, time rewinds 2 s and the teacher
// shows it that stretch (recorded as a lesson); then the cat carries on alone.
export function runWithRescues(teacherFn, seed, maxRescues = 3, { day = 1 } = {}) {
  const { memory } = teach(teacherFn);
  const rec = new Recorder(memory);
  const course = runCourse(seed, { day });
  const fish = makeFish(course, seed);
  const end = courseEnd(course);
  const cat = newCat();
  const snaps = [];
  const taken = new Set();
  let time = 0, rescues = 0;
  const brain = clone(memory);
  while (time < 150 && cat.s < end) {
    snaps.push({ ...cat, time }); if (snaps.length > 180) snaps.shift();
    const speed = runSpeed(time);
    step(cat, course, speed, brain(cat, course, speed, fish, taken), DT);
    for (const p of catchFish(cat, fish, taken)) taken.add(p.id);
    time += DT;
    if (!cat.dead) continue;
    if (rescues === maxRescues) break;
    rescues++;
    const failAt = cat.deadBy;
    const back = snaps[Math.max(0, snaps.length - 120)];
    Object.assign(cat, back, { dead: false, deadBy: null }); time = back.time; snaps.length = 0;
    while (cat.s - CAT_LEN / 2 < rowEnd(failAt) + 2) {
      const sp = runSpeed(time);
      const action = teacherFn(cat, course, sp, fish, taken);
      record(rec, cat, course, sp, action, time, fish, taken);
      step(cat, course, sp, action, DT); time += DT;
      if (cat.dead) break;
    }
    rec.flushAll();
    if (cat.dead) break;
  }
  return { metres: Math.round(cat.s), rescues, fish: taken.size, finished: !cat.dead && cat.s >= end };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log('perfect teacher on teach course:', play(teachCourse(), teacher(0), { fish: LESSON_FISH }));
  for (const s of [7, 8, 9]) console.log(`perfect teacher, course ${s}:`, [1, 2, 3].map((day) => { const c = runCourse(s, { day }); const r = play(c, teacher(0), { speedAt: runSpeed, fish: makeFish(c, s) }); return `day ${day} ${r.dead ? 'DIED ' + r.by : 'ok'} (${r.fish} fish)`; }).join(', '));
  const teachers = [['careful', () => teacher(0)], ['greedy', () => teacher(0, 1, { greedy: true })], ['jumper', () => teacher(0, 1, { prefersJumping: true })], ['greedy jumper', () => teacher(0, 1, { greedy: true, prefersJumping: true })], ['sloppy', () => teacher(0.08, 3)]];
  for (const [name, t] of teachers) {
    const results = [7, 8, 9, 10, 11].map((s) => teachAndRun(t(), s));
    console.log(name.padEnd(14), `lesson ${results[0].taughtOk ? 'ok' : 'DIED'} ${results[0].lessonFish} fish | cat alone:`, results.map((r) => `${r.run.metres}${r.run.dead ? 'x' : '✓'} ${r.run.fish}🐟`).join(', '));
  }
  console.log('untaught cat:', [7, 8, 9, 10, 11].map((s) => play(runCourse(s), clone(new Memory()), { speedAt: runSpeed }).metres).join(', '));
  for (const [name, t] of teachers.slice(0, 2)) for (const day of [1, 2, 3]) {
    const r = [7, 8, 9, 10, 11, 12, 13, 14].map((s) => runWithRescues(t(), s, 3, { day }));
    console.log(`${name} day ${day} with up to 3 rescues:`, r.map((x) => `${x.metres}m/${x.rescues}r/${x.fish}🐟${x.finished ? '✓' : ''}`).join('  '));
  }
}
