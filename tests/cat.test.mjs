// Automated checks that the cat really learns from you.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { play, clone, teacher, teachAndRun, runWithRescues } from './sim.mjs';
import { runCourse, runSpeed } from '../js/world.js';
import { Memory } from '../js/brain.js';

test('an untaught cat crashes almost immediately', () => {
  const r = play(runCourse(7), clone(new Memory()), { speedAt: runSpeed });
  assert.ok(r.dead && r.metres < 50, `untaught cat reached ${r.metres} m`);
});

test('one 20-second lesson takes it hundreds of metres on its own', () => {
  const runs = [7, 8, 9, 10, 11].map((s) => teachAndRun(teacher(0.08, 3), s).run.metres);
  const median = runs.sort((a, b) => a - b)[2];
  assert.ok(median >= 300, `median ${median} m (${runs.join(', ')})`);
});

test('a rescue lesson fixes the mistake: most courses get finished with up to 3 rescues', () => {
  const results = [7, 8, 9, 10, 11, 12, 13, 14].map((s) => runWithRescues(teacher(0), s));
  const finished = results.filter((r) => r.finished).length;
  assert.ok(finished >= 6, `${finished} of 8 finished`);
});

test('the perfect teacher can always clear the course (it is fair)', () => {
  for (const s of [7, 8, 9]) assert.ok(!play(runCourse(s), teacher(0), { speedAt: runSpeed }).dead);
});
