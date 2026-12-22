# Drill pilot: rules

Written before any of the 20 repositories was run, so the rules can't follow the results.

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
| Can a reviewer be tested? | On 3 repositories, at least 8 changes each that provably introduced a bug |

"Can be proven" means a test that came with the fix fails without it and passes with it, today or at the time of the fix.

## Judging misses

A lead becomes a **proven miss** only when a new test fails with the fix undone and passes with it, three times each. Two judges then see each one separately and answer:

1. Is the behaviour with the fix undone wrong for a real user, not just different?
2. Would you want a test for this in the project, knowing it costs upkeep?

A miss counts only when both answer yes to both. Judges also get planted controls, unmarked: harmless changes that should get a no, and serious bugs that should get a yes. A judge who fails a control has all their answers discarded.
