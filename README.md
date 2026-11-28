# Copycat

**You teach. It runs.** Show a cat how to run a three-lane course, then watch it try alone, copying what you did. It even copies whether you go for the fish.

**Play:** https://whenommmm.github.io/copycat/ (in the browser, nothing to install; works on desktop and phones)

![Copycat](preview.png)

## How to play

1. **Teach (about 30 seconds).** You run the lesson course. Change lanes with **A / D** or the **arrow keys** (or swipe left/right) and jump with **Space** (or swipe up, or tap).
2. **Watch.** The cat runs today's course on its own. In every moment it does what you did in the most similar moment of your lesson.
3. **Rescue.** When it crashes, time rewinds two seconds and you show it that bit. It learns from the rescue and carries on. You get three rescues.
4. **Score.** Stars for finishing with fewer rescues; fish for what it catches on its own. Careful teaching wins stars, greedy teaching wins fish (and needs more rescues). You can't have both easily, so you play again to teach it differently.

Everyone gets the same course each day, and the end screen copies a shareable result:

```
Copycat #3 ★★☆
🐟 41/88 · 726 m · 1 rescue
🟩🟩🟩🟥🟩🟩🟩🟩🟩🟩
```

Each new day also brings something the cat has never been taught: squeeze walls on day 2 (jump through the only gap), holes in one lane on day 3. To preview a later day, add `?day=2` or `?day=3` to the address.

## How the cat learns (the AI)

The cat is a small imitation learner (k-nearest-neighbour behaviour cloning) that runs in the browser, with no server and no model download.

- **What it sees** (`js/world.js`, `features`): whether it's in the air; for the next two rows, how many seconds away they are and what's in its own lane and the lanes beside it; how close the nearest fish is in each lane. Time is in seconds, not metres, so a lesson taught at lesson speed still works when the course speeds up.
- **What it remembers** (`js/brain.js`): every moment of your lesson and rescues, with what you did (run, left, right, jump). A jump or hop happens on one frame but you run for many frames before it, so the moments just before an action are dropped and the action is stored three times. Each moment is also stored mirrored (it assumes you'd dodge the mirror image the other way); mirrored moments count as a little less similar, so what you actually did wins.
- **How it decides:** it finds the three most similar moments it remembers and does what you did in them. If that's impossible (hopping off the road), it does the next most similar thing.
- **Attention:** it pays attention to whatever is closest. A row that's still far away counts for little (so it can think about fish), and fish count for little when a row is about to arrive.

It is never told the rules. An untaught cat runs straight into the first block; a cat taught by someone who jumps low blocks jumps them, and one taught by someone who dodges, dodges.

## Tests

```
node --test tests/
```

Six checks with scripted teachers (`js/teacher.js`): an untaught cat crashes at the first thing in its lane; one lesson takes it hundreds of metres; it copies your style (a jumper teaches a jumper, a dodger teaches a dodger); a greedy teacher raises a greedy cat (more fish, more rescues); rescue lessons fix its mistakes; and every course on days 1 to 3 can be cleared. `node tests/sim.mjs` prints the numbers behind them.

In the browser, `?autopilot` lets a scripted teacher play the teaching parts (`?autopilot&greedy` for a greedy one).

## Built with

Plain JavaScript modules and [Three.js](https://threejs.org/) 0.160 (MIT), loaded from a CDN. No build step: serve the folder with any static server.

The cat is "Kitten" by [Quaternius](https://poly.pizza/m/qKICY6xla2) (CC0 1.0), recoloured black with teal eyes. Its run, jump and fall animations are the model's own. See `assets/CREDITS.txt`.

The look comes from my earlier Unity game [SphereRunner](https://github.com/whenommmm/SphereRunner): a white road floating in light grey fog, solid black blocks, a teal accent.

## Who did what

I (Vansh Srivastava) directed the game and played every version; the code was written by an AI coding assistant (Claude Code).

- **Me:** rejected the first prototype the AI built for this test (too much reading) and asked for a visually simpler game with a better use of AI; picked Copycat after playtesting it against a second prototype; set the look (my SphereRunner's style, a Temple Run-like view from behind, no background), the controls (three lanes and jump, no slide) and the low-poly black cat; asked for replayability and chose which ideas to build.
- **The AI:** proposed the Copycat idea from research into games where AI is the mechanic; designed and tuned the learning (features, memory, mirroring, attention) using simulations and the tests above; wrote all the code; found and recoloured the cat model; proposed the fish trade-off, the daily share card and the day-by-day new obstacles.
