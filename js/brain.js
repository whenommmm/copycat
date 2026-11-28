// The cat's memory: learning from demonstration.
//
// While you play, every moment is stored as a memory: what the cat could see (features from
// world.js) and what you did (run, hop left, hop right or jump). When the cat runs alone, it
// looks at what it sees, finds the most similar moments in its memory (k-nearest neighbours)
// and does what you did then. It never gets told the rules: it only knows you.
import { T1 } from './world.js';

const K = 3;
// How much each feature matters when comparing two moments. In the air vs on the ground matters
// most; then what's in its own lane, then the lanes beside it, then how soon; the row after next
// counts for less; fish count about as much as the lanes beside it.
//               air  t1   own(low,tall,gap)  left right  t2   own2(low,tall,gap)  left2 right2  fish(own,left,right)
const WEIGHTS = [6, 3.0, 3, 3, 3, 2.5, 2.5, 0.1, 0.2, 0.2, 0.2, 0.15, 0.15, 2, 2, 2];

const MIRROR_ACTION = { run: 'run', jump: 'jump', left: 'right', right: 'left' };
const MIRROR_PENALTY = 0.4;
// features: [air, t1, ownLow, ownTall, ownGap, left, right, t2, ownLow2, ownTall2, ownGap2, left2, right2, fishOwn, fishLeft, fishRight]
function mirror(f) {
  const g = f.slice();
  g[5] = f[6]; g[6] = f[5]; g[11] = f[12]; g[12] = f[11]; g[14] = f[15]; g[15] = f[14];
  return g;
}

export class Memory {
  constructor(saved) {
    this.moments = saved ? saved.moments : [];
    this.lessons = saved ? saved.lessons : 0;
  }

  // Every moment is also stored mirrored (left and right swapped): the cat assumes that if you
  // hopped left around something, you'd hop right around its mirror image. Mirrored moments count
  // as slightly less similar, so what you actually did always wins when it matches.
  remember(f, action, lesson = this.lessons) {
    const r = (v) => Math.round(v * 1000) / 1000;
    this.moments.push({ f: f.map(r), a: action, l: lesson });
    this.moments.push({ f: mirror(f).map(r), a: MIRROR_ACTION[action], l: lesson, m: 1 });
  }

  forgetSince(count) {
    this.moments.length = count;
  }

  get size() {
    return this.moments.length;
  }

  // How many jumps and dodges you've shown it (each one is stored three times, plus mirrored copies).
  get skills() {
    let jump = 0, dodge = 0;
    for (const m of this.moments) {
      if (m.m) continue;
      if (m.a === 'jump') jump++;
      else if (m.a === 'left' || m.a === 'right') dodge++;
    }
    return { jump: Math.round(jump / 3), dodge: Math.round(dodge / 3) };
  }

  // Decide what to do now: whatever you did in the most similar moments. canDo(action) says what's
  // possible right now (it can't hop off the road); if the favourite isn't, it takes the next one.
  // Returns the action and the memories it was based on.
  decide(f, canDo = () => true) {
    if (this.moments.length === 0) return { action: 'run', used: [] };
    const best = [];
    for (let i = 0; i < this.moments.length; i++) {
      const m = this.moments[i];
      let d = m.m ? MIRROR_PENALTY : 0;
      for (let j = 0; j < f.length; j++) { const x = (f[j] - m.f[j]) * WEIGHTS[j]; d += x * x; }
      if (best.length < K) { best.push({ i, d }); best.sort((a, b) => a.d - b.d); }
      else if (d < best[K - 1].d) { best[K - 1] = { i, d }; best.sort((a, b) => a.d - b.d); }
    }
    const votes = { run: 0, left: 0, right: 0, jump: 0 };
    for (const b of best) votes[this.moments[b.i].a] += 1 / (0.05 + Math.sqrt(b.d));
    let action = 'run';
    for (const a of ['left', 'right', 'jump']) if (votes[a] > votes[action] && canDo(a)) action = a;
    const used = best.filter((b) => this.moments[b.i].a === action).map((b) => b.i);
    return { action, used };
  }

  toJSON() {
    return { moments: this.moments, lessons: this.lessons };
  }
}

// Records your lessons frame by frame. A jump or a hop happens on one frame, but you spend many
// frames just running up to it, so the running moments from the split second before would
// outvote it. When you act, those few moments are dropped and the action is stored three times.
const SETTLE = 0.05; // seconds a moment waits before it's stored
export class Recorder {
  constructor(memory) {
    this.memory = memory;
    this.pending = [];
  }

  frame(f, action, t) {
    if (action !== 'run') {
      this.pending = this.pending.filter((p) => t - p.t > SETTLE && p.a !== 'run');
      this.flushAll();
      for (const jitter of [-0.008, 0, 0.008]) { const g = f.slice(); g[T1] += jitter; this.memory.remember(g, action); }
      return;
    }
    this.pending.push({ f, a: action, t });
    while (this.pending.length && t - this.pending[0].t > SETTLE) {
      const p = this.pending.shift();
      this.memory.remember(p.f, p.a);
    }
  }

  flushAll() {
    for (const p of this.pending) this.memory.remember(p.f, p.a);
    this.pending = [];
  }

  discard() {
    this.pending = [];
  }
}
