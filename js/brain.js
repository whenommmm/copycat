// The cat's memory: learning from demonstration.
//
// While you play, every moment on the ground is stored as a memory: what the cat could see
// (features from world.js) and what you did (run, jump or duck). When the cat runs alone,
// it looks at what it sees, finds the most similar moments in its memory (k-nearest
// neighbours) and does what you did then. It never gets told the rules: it only knows you.

const K = 3;
// How much each feature matters when comparing two moments: obstacle type matters most
// (a bird is never "similar" to a box), then time to the next obstacle, then the one after.
const WEIGHTS = [1.0, 3, 3, 3, 3, 0.35, 0.8, 0.8, 0.8, 0.8];

export class Memory {
  constructor(saved) {
    this.moments = saved ? saved.moments : [];
    this.lessons = saved ? saved.lessons : 0;
  }

  remember(f, action, lesson = this.lessons) {
    this.moments.push({ f: f.map((v) => Math.round(v * 1000) / 1000), a: action, l: lesson });
  }

  forgetSince(count) {
    this.moments.length = count;
  }

  get size() {
    return this.moments.length;
  }

  // How many jumps and ducks you've shown it (each jump is stored three times; a duck spans many frames).
  get skills() {
    let jump = 0, duck = 0, prev = null;
    for (const m of this.moments) {
      if (m.a === 'jump') jump++;
      if (m.a === 'duck' && prev !== 'duck') duck++;
      prev = m.a;
    }
    return { jump: Math.round(jump / 3), duck };
  }

  // Decide what to do now. Returns the action and the memories it was based on.
  decide(f) {
    if (this.moments.length === 0) return { action: 'run', used: [] };
    const best = [];
    for (let i = 0; i < this.moments.length; i++) {
      const m = this.moments[i];
      let d = 0;
      for (let j = 0; j < f.length; j++) { const x = (f[j] - m.f[j]) * WEIGHTS[j]; d += x * x; }
      if (best.length < K) { best.push({ i, d }); best.sort((a, b) => a.d - b.d); }
      else if (d < best[K - 1].d) { best[K - 1] = { i, d }; best.sort((a, b) => a.d - b.d); }
    }
    const votes = { run: 0, jump: 0, duck: 0 };
    for (const b of best) votes[this.moments[b.i].a] += 1 / (0.05 + Math.sqrt(b.d));
    let action = 'run';
    for (const a of ['jump', 'duck']) if (votes[a] > votes[action]) action = a;
    const used = best.filter((b) => this.moments[b.i].a === action).map((b) => b.i);
    return { action, used };
  }

  toJSON() {
    return { moments: this.moments, lessons: this.lessons };
  }
}

// Records your lessons frame by frame. A jump happens on one frame, but you spend many frames
// just running up to it, so the running moments from the split second before a jump would
// outvote it. When you jump, those few moments are dropped and the jump is stored three times.
const SETTLE = 0.05; // seconds a moment waits before it's stored
export class Recorder {
  constructor(memory) {
    this.memory = memory;
    this.pending = [];
  }

  frame(f, action, t) {
    if (action === 'jump') {
      this.pending = this.pending.filter((p) => t - p.t > SETTLE && p.a !== 'run');
      this.flushAll();
      for (const jitter of [-0.008, 0, 0.008]) this.memory.remember([f[0] + jitter, ...f.slice(1)], 'jump');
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
