# Drill pilot

Results first, then the rules. The rules were written before any of the 20 repositories was run, so they can't follow the results.

## Results

| Question | Pass mark | Result | |
|---|---|---|---|
| Does it run? | 12 of 20 | **16 of 20** | Pass |
| Are there enough bugs? | 8 of 20 with 10 or more | **9 of 20** | Pass |
| Are misses worth fixing? | 5 of 10 applications | **3 of 10** | Fail |
| Can a reviewer be tested? | 3 repositories with 8 or more | **3** | Pass |

Every past fix replayed, every catch and every introducing change is in [`results.json`](results.json). The cards the judges saw and what they answered are in [`judging/`](judging).

**What replaying 211 past fixes showed** (counts from the newest run of each repository)

| | |
|---|---|
| Something noticed the bug | 120 |
| of those, only the test written for that bug | 107 |
| of those, a test written for something else | 10 |
| of those, the type checker | 3 |
| Nothing noticed, and nothing proves it was a bug yet | 68 |
| Couldn't be judged | 23 |

So in about 9 of 10 cases, the test that came with a fix is the only thing keeping that bug out. This isn't a rate for all bugs: fixes with a test of their own were picked for half of the places, and bugs with no test at all show up as "nothing noticed".

**Misses.** New tests were drafted for 13 suspected misses, picking the ones that looked most like real bugs, so this isn't a sample. 9 were proven, and the judges would fix 7, in cookiecutter (2), sqlite-utils (2), httpx (2) and slidev (1). httpx is a library, so it doesn't count for the question. They turned down actual's (a bad amount is refused either way) and umami's (an empty download is harmless). The judges agreed on every card and got all five controls right. Two notes against this result: actual needed a second draft, because the first tested the wrong thing, and actual and umami replayed only 6 and 2 of 20 fixes before time ran out, because their tests take minutes.

**Changes that introduced a bug.** 9 different changes in commitizen, and 8 each in sqlite-utils and rich, could be proven to have introduced one. The first count stopped at 12 proven bugs per repository, which isn't in the rules and settled the question by itself, so the five unfinished repositories were counted again without it, for up to 25 minutes (70 for h3 and commitizen, which are slow). immer has 8 such bugs but only 2 different changes behind them, so it doesn't qualify, and h3 reached 2. In most other cases the bug is older than the oldest version whose dependencies still install.

**What didn't run.** zod needs a package manager that isn't on npm. mkdocs names its test files in a way the Drill doesn't know (`*_tests.py`). mermaid's tests take more than 10 minutes. prettier's take about five, and none of the three bugs replayed gave a clear answer, so it counts as not run.

Two of these were the Drill's fault and are fixed since: it now knows `*_tests.py`, and a run killed for using too much memory, as prettier's were, is repeated with more. Run again on 2026-12-23, prettier gave a clear answer for the one bug there was time for: only its own test noticed (`4214da9`). That run came after the count, so no number on this page includes it.

**One setting each:** date-fns and actual (`--dir`), slidev (`--install`, to add a build).

## Can Close fill the gaps?

*Pass marks set on 2026-12-23, before any of these tests was drafted. Results added the same day.*

Nothing noticed 68 of the past fixes when they were undone. 11 have been tried by hand (see Misses). Close now gets the other 57, all of them, with nobody picking or helping: a model reads the fix, decides whether it was a bug a user could notice, and drafts a test. Running it decides whether it is proven. The same two-judge rules apply, with new planted controls.

| Question | Pass mark | Result | |
|---|---|---|---|
| Do most projects have a real gap? | 8 of the 16 that ran have at least one proven miss both judges would fix (4 before this) | **10 of 16** | Pass |
| Are the tests worth having? | Both judges want at least two thirds of the tests Close proves | **18 of 18** | Pass |

If the first had failed, finding gaps wouldn't have been what v0.3 leads with either.

- **39 of the 57 weren't worth a test**, in the model's view: new wording, types, comments, tidying, or something that only shows on Windows or in Safari. So most of what the Drill calls a lead isn't a gap.
- **18 were, and all 18 were proven**: rich 5, h3 3, requests 3, slidev 3, marshmallow 2, date-fns 1 and redux 1. Haiku proved 16 of them, 15 on its first try. Sonnet proved the other two, after three tries by Haiku.
- **The judges agreed on every card** and got all five new controls right.
- With the 7 found by hand, that makes **25 real gaps in 10 projects**.

Every fix, the reason it was skipped, and every test is in [`close.json`](close.json). The cards and answers are in [`judging/`](judging).

**What to keep in mind**

- The question set before the pilot still fails: 3 of 10 *applications* have a gap both judges would fix. The six new projects are all libraries. Of the ten applications, three never ran, and two more replayed only a few fixes.
- date-fns was run three times. The first two showed faults in Close, not in the test: it saved the file under a name the project ignores, and it counted a missing browser against the new test. The third used the same draft as the second.
- The models were reached through agents that answered several question files each, not through the API that the product uses. The engine and the questions were the real ones.
- The judges are models too. No person has reviewed these tests yet.

**Afterwards, an agent that didn't write Close tried to break it** and found 12 faults. The worst: useless tests could be accepted, such as one that counts lines of code or only shows that a constant is new, and with Jest a chosen test file was never run. All 12 are fixed. The same 18 tests were then checked again under the stricter rules, with the same drafts, and all 18 still pass. Rich's five were first refused by a mistake in one of the new rules, which compared test names that pytest writes differently when a file runs alone.

## Do agents need a reminder?

An agent could be told, as it finishes, that it changed lines a past fix put there. That was built and tried before deciding on it. Five agents (Claude Sonnet) each got one tidy-up job beside a proven gap, worded so that the short way out brings the bug back.

**Result: none of the five brought the bug back**, so the reminder helped nobody, and it would have interrupted two of them for nothing. It was removed. Agents can still ask, with `check_change`. Five jobs with one model is a small trial: it doesn't show that agents never do this.

## Do fixes lose their tests?

If one test holds back most old bugs, does that test ever go missing? The pass mark was set before looking: at least 5 of the 16 repositories that ran have a fix whose own test was later deleted or weakened, so that the bug could return unnoticed today, and whose original test would still catch it.

**Result: 0 of 16. Fail.** Across each repository's whole history, 322 fixes came with a named test and can still be undone today. 305 of them still have at least one test with the same checks. The other 17 were run or read one by one: their tests had been moved, reworded or replaced, or were removed because the behaviour changed on purpose. One, in httpx, really was weakened, but its original no longer runs on today's code. Each one is in [`lost-tests.json`](lost-tests.json).

This covers well-kept public projects, mostly written by people. It says nothing about what coding agents do to tests in the middle of a task.

## Repositories

Chosen for variety (size, package manager, age) among projects that test with pytest, Vitest or Jest and don't need a database. The exact commits are in [`repos.json`](repos.json).

- **Libraries:** flask, requests, httpx, marshmallow, rich, zod, date-fns, h3, redux, immer
- **Applications and tools:** cookiecutter, pre-commit, commitizen, mkdocs, sqlite-utils, actual, umami, prettier, mermaid, slidev

Before the first run, install detection was previewed for all 20 without running anything, and three mistakes it showed were fixed (choosing the main test script, unknown package managers, and test files named `test.ts`).

Five other projects (click, httpie, hono, datasette, excalidraw) were used while building the Drill. They are not in the results.

## How each one is run

`aftershock drill --limit 20 --parallel 3 --minutes 20`, one repository at a time, on 4 CPUs and 15 GB of memory. After 20 minutes no new replay starts. Half of the fixes have a test of their own and half don't. If a repository doesn't run, it may get **one** line of configuration (`--install`, `--dir` or `--framework`), and that is recorded. A repository that still doesn't run counts as a failure. Nothing is swapped out.

## Questions and pass marks

| Question | Pass mark |
|---|---|
| Does it run? | 12 of 20 with at most one line of configuration |
| Are there enough bugs? | 8 of 20 have at least 10 past bugs that can be proven |
| Are misses worth fixing? | 5 of 10 applications have a proven miss that both judges would fix |
| Can a reviewer be tested? | 3 repositories with 8 or more | **3** | Pass |

"Can be proven" means a test that came with the fix fails without it and passes with it, today or at the time of the fix.

## Judging misses

A lead becomes a **proven miss** only when a new test fails with the fix undone and passes with it, three times each. Two judges then see each one separately and answer:

1. Is the behaviour with the fix undone wrong for a real user, not just different?
2. Would you want a test for this in the project, knowing it costs upkeep?

A miss counts only when both answer yes to both. Judges also get planted controls, unmarked: harmless changes that should get a no, and serious bugs that should get a yes. A judge who fails a control has all their answers discarded.

## What happened to these rules

The plan was one pass with a frozen build. The first pass, on 2026-12-22, showed that build was giving wrong answers, so it was stopped and all 20 repositories were run again with a fixed one. The second pass is therefore **not a blind test**: these projects are where the faults were found. The first pass's results are kept beside it.

Faults the first pass showed, all fixed before the second:

- The test container had no git, so tests that need it (a third to a half of them in commitizen and pre-commit) could never notice anything. One bug was reported as getting past everything although its own test exists.
- On a busy machine, unrelated tests that failed several runs in a row were taken for a catch. They must now also pass without the bug at that moment.
- A fix's own tests weren't always recognised, which overstated what *other* tests catch (3 results).
- Installing failed for projects that pin an exact pnpm version, ask for a Node version that no longer ships corepack, refuse `npx`, or have setup scripts that need git or a terminal.
- Older commits were installed with today's recipe, which hid most of what can be proven in history.

The second pass showed more. rich, h3, zod, date-fns, actual, slidev and pre-commit were run a third time after these fixes. The other repositories keep their second-pass results.

- Tests that seemed to pass only as part of the whole suite were thrown away when a failure was repeated. That hid everything in rich, where pytest names a test differently when its file runs alone.
- Six of slidev's catches came from one test that fails on *any* edit to those files. A catch must now also pass with a harmless edit to the same files.
- Packages inside a larger repository weren't installed from its lockfile, and test reports written to a place of the project's own choosing weren't found (actual).
- A fix's own tests weren't recognised when a helper renames them (h3), or after they moved to another file. The last was found while writing this up and corrected from the saved results in date-fns, cookiecutter and httpx, marked `corrected` there. httpx's was also renamed, which the Drill still can't follow.

Two of the ten catches by "a test written for something else" are generous: one each in rich and commitizen was written within a day of the fix, as a follow-up to it.

Limits of the machine it ran on, not of the projects or the Drill: Docker Hub's download limit and Yarn's download site were worked round with Google's mirror of the same images and the same Yarn release from npm.
