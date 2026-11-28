// A scripted teacher: plays the way a person might. Used by the automated tests and by the
// ?autopilot browser check. It is never used to drive the cat when you play.
import { rowsAhead, seededRandom, possible, CAT_LEN } from './world.js';

// jitter: how sloppy its timing is (seconds). prefersJumping: jumps low blocks instead of dodging
// them. greedy: hops over to grab fish when nothing is in the way.
export function teacher(jitter = 0, seed = 1, { prefersJumping = false, greedy = false } = {}) {
  const rnd = seededRandom(seed);
  let plan = null;
  return (cat, course, speed, fish = null, taken = null) => {
    const [r, next] = rowsAhead(cat, course, 2);
    if (!r) return 'run';
    const front = cat.s + CAT_LEN / 2;
    const t = (r.s - front) / speed;
    if (!plan || plan.row !== r.id) plan = { row: r.id, j: (rnd() - 0.5) * jitter, target: null };
    if (r.kind === 'gap') return t < 0.05 + plan.j && possible(cat, 'jump') ? 'jump' : 'run';
    if (greedy && fish && t > 0.7) {
      const p = fish.find((q) => !taken?.has(q.id) && q.h < 1 && q.s > front && q.s < r.s - 2 && (q.s - front) / speed < 0.9);
      if (p && p.lane !== cat.lane) { const a = p.lane < cat.lane ? 'left' : 'right'; if (possible(cat, a)) return a; }
    }
    if (t > 0.55 + plan.j) return 'run'; // not yet
    if (plan.target === null) plan.target = chooseLane(cat.lane, r, next, prefersJumping);
    if (cat.lane !== plan.target) {
      if (t < 0.06) return 'run'; // too late to hop: it would hit the block from the side
      const a = plan.target < cat.lane ? 'left' : 'right';
      return possible(cat, a) ? a : 'run';
    }
    const own = r.lanes[cat.lane];
    if (own === 'low' && t < 0.12 + plan.j * 0.5 && possible(cat, 'jump')) return 'jump';
    if (own === 'hole' && t < 0.05 + plan.j * 0.5 && possible(cat, 'jump')) return 'jump';
    return 'run';
  };
}

// An open lane close by is best, something it can jump (a low block or a hole) is next, a tall
// block is never an option.
function chooseLane(lane, r, next, prefersJumping) {
  const cost = (l) => {
    const c = r.lanes[l];
    let k = c === null ? 0 : c === 'low' || c === 'hole' ? (prefersJumping ? 0.5 : 1.5) : 99;
    k += Math.abs(l - lane);
    if (next && next.kind === 'blocks' && next.lanes[l] === 'tall') k += 0.4;
    return k;
  };
  let best = lane;
  for (const l of [0, 1, 2]) if (cost(l) < cost(best)) best = l;
  return best;
}
