// Automated checks that the cat really learns from you.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { play, clone, teacher, teachAndRun, runWithRescues } from './sim.mjs';
import { runCourse, runSpeed, teachCourse, newCat, step, features, possible, courseEnd } from '../js/world.js';
import { Memory, Recorder } from '../js/brain.js';

test('an untaught cat crashes at the first thing in its lane', () => {
  for (const s of [7, 8, 9, 10, 11]) {
    const r = play(runCourse(s), clone(new Memory()), { speedAt: runSpeed });
    assert.ok(r.dead && r.metres < 80, `course ${s}: untaught cat reached ${r.metres} m`);
  }
});

test('one 30-second lesson takes it hundreds of metres on its own', () => {
  const runs = [7, 8, 9, 10, 11].map((s) => teachAndRun(teacher(0.08, 3), s).run.metres);
  const median = runs.sort((a, b) => a - b)[2];
  assert.ok(median >= 400, `median ${median} m (${runs.join(', ')})`);
});

// Teach two cats the same lesson course: one by a player who jumps low blocks, one by a player who
// dodges them. Each cat should then handle low blocks the way its own teacher did.
test('it copies your style: a jumper teaches a jumper, a dodger teaches a dodger', () => {
  const styleOf = (teacherFn) => {
    const memory = new Memory();
    play(teachCourse(), teacherFn, { recorder: new Recorder(memory) });
    let jumps = 0, dodges = 0;
    for (const seed of [7, 8, 9]) {
      const course = runCourse(seed), cat = newCat(), end = courseEnd(course);
      for (let time = 0; !cat.dead && cat.s < end; time += 1 / 60) {
        const f = features(cat, course, runSpeed(time));
        const a = memory.decide(f, (x) => possible(cat, x)).action;
        const lowAheadWithRoomBeside = f[2] === 1 && f[1] < 0.6 && (f[5] === 0 || f[6] === 0);
        if (lowAheadWithRoomBeside && possible(cat, a)) { if (a === 'jump') jumps++; if (a === 'left' || a === 'right') dodges++; }
        step(cat, course, runSpeed(time), a, 1 / 60);
      }
    }
    return { jumps, dodges };
  };
  const jumper = styleOf(teacher(0, 1, { prefersJumping: true }));
  const dodger = styleOf(teacher(0));
  assert.ok(jumper.jumps > jumper.dodges, `jumper's cat: ${JSON.stringify(jumper)}`);
  assert.ok(dodger.dodges > dodger.jumps, `dodger's cat: ${JSON.stringify(dodger)}`);
});

test('a rescue lesson fixes the mistake: most courses get finished with up to 3 rescues', () => {
  const results = [7, 8, 9, 10, 11, 12, 13, 14].map((s) => runWithRescues(teacher(0.08, 3), s));
  const finished = results.filter((r) => r.finished).length;
  assert.ok(finished >= 6, `${finished} of 8 finished`);
});

test('the perfect teacher can always clear the course, on day 1 and later days (it is fair)', () => {
  for (const s of [7, 8, 9, 10, 11, 12]) {
    assert.ok(!play(runCourse(s), teacher(0), { speedAt: runSpeed }).dead, `day 1 course ${s}`);
    assert.ok(!play(runCourse(s, { day: 2 }), teacher(0), { speedAt: runSpeed }).dead, `day 2 course ${s}`);
  }
});
