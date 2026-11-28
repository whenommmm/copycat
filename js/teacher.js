// A scripted teacher: plays the way a person might. Used by the automated tests and by the
// ?autopilot browser check. It is never used to drive the cat when you play.
import { rowsAhead, seededRandom, possible, CAT_LEN } from './world.js';

// jitter: how sloppy its timing is (seconds). prefersJumping: jumps low blocks instead of dodging them.
export function teacher(jitter = 0, seed = 1, { prefersJumping = false } = {}) {
  const rnd = seededRandom(seed);
  let plan = null;
  return (cat, course, speed) => {
    const [r, next] = rowsAhead(cat, course, 2);
    if (!r) return 'run';
    const t = (r.s - (cat.s + CAT_LEN / 2)) / speed;
    if (!plan || plan.row !== r.id) plan = { row: r.id, j: (rnd() - 0.5) * jitter, target: null };
    if (r.kind === 'gap') return t < 0.05 + plan.j && possible(cat, 'jump') ? 'jump' : 'run';
    if (t > 0.55 + plan.j) return 'run'; // not yet
    if (plan.target === null) plan.target = chooseLane(cat.lane, r, next, prefersJumping);
    if (cat.lane !== plan.target) {
      if (t < 0.06) return 'run'; // too late to hop: it would hit the block from the side
      const a = plan.target < cat.lane ? 'left' : 'right';
      return possible(cat, a) ? a : 'run';
    }
    if (r.lanes[cat.lane] === 'low' && t < 0.12 + plan.j * 0.5 && possible(cat, 'jump')) return 'jump';
    return 'run';
  };
}

// An open lane close by is best, a low block (jump it) is next, a tall block is never an option.
function chooseLane(lane, r, next, prefersJumping) {
  const cost = (l) => {
    const c = r.lanes[l];
    let k = c === null ? 0 : c === 'low' ? (prefersJumping ? 0.5 : 1.5) : 99;
    k += Math.abs(l - lane);
    if (next && next.kind === 'blocks' && next.lanes[l] === 'tall') k += 0.4;
    return k;
  };
  let best = lane;
  for (const l of [0, 1, 2]) if (cost(l) < cost(best)) best = l;
  return best;
}
