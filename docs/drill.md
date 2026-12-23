# The Drill

```bash
aftershock drill
```

The Drill finds bugs your repository has already fixed, brings each one back into today's code, and shows what notices. It needs Docker and a full clone. It needs no account and no AI key.

> `aftershock` is not on npm yet, so don't install it from there. From a clone of this repository, run `npm install && npm run build:cli`, and then `node dist/aftershock.mjs drill --repo <path>`.

## What it does

1. **Finds likely bug fixes** in your main branch's history, from commit messages, linked issues and what changed. It leaves out fixes that only touch types, comments or docs, because no test could notice them.
2. **Installs today's code once** in Docker. After that, every run gets a fresh copy with no network.
3. **Runs your tests twice.** Only tests that pass both times can count as noticing anything.
4. **Breaks a file on purpose.** If no test notices, your tests aren't running against this copy, and the drill stops instead of giving you a wrong answer. Projects that build before testing need the build in `--install`.
5. **Undoes one fix at a time**, with the data, templates and scripts it changed, keeping every later change. Then it runs your tests and type checker. A failure must repeat to count, and the same tests must pass at that moment with only a comment added in place of the bug. That leaves out noise, and tests that fail on any edit, such as a snapshot of a build. One that only says new code is missing doesn't count.

## What the results mean

| Result | Meaning |
|---|---|
| **Got through** | The bug is proven, and nothing failed when it came back |
| **Unproven lead** | Undoing the fix broke nothing, and no test proves it was a bug. It may be a gap, or may never have been a bug |
| **Protected by one test** | Only the test written for that bug noticed, even if it has moved to another file since. If someone removes or weakens it, the bug can return |
| **Caught by your other tests** | A test written for something else failed |
| **Caught by your type checker** | Types reported it |
| **Can't tell** | The run didn't give a clear answer, for example because the bug's own test still passed with the fix undone. The reason is shown |

A bug is *proven* when a test fails with the fix undone and passes with it.

**Expect few bugs to be caught by other tests.** Every bug here once slipped past the tests you had, so a low number is normal and isn't a score. The gaps are what to look at.

The Drill can't tell you that code is safe. It only covers bugs you have already found once.

## Which change introduced a bug

`--trace` runs a bug's own test on older versions of your code until it finds the change where it started failing. When old code can't run, the report says so instead of guessing.

## Testing an AI reviewer

```bash
aftershock drill --reviewer claude
aftershock drill --reviewer 'your-review-command'
```

The reviewer sees the real past changes that introduced bugs, as they looked on the day: no later history, no fix, no pull request numbers. Changes with no known bug are mixed in, so a reviewer that flags everything doesn't look good.

- `claude` sends each change and its files to Claude Sonnet 5.6 in one request.
- A command runs in a folder with the change on the branch `change`, on top of `main`, and gets the diff on standard input. It can answer in plain words, or as `{"findings": [{"file", "line", "serious", "text"}]}`.

A bug counts as noticed only when a **serious** finding in the right file describes that same bug. A separate call to Claude Sonnet 5.6 decides, so `ANTHROPIC_API_KEY` is needed even for your own command. That call holds the findings and the code of the fix. The finding is shown so you can disagree, and you confirm before anything is sent.

Two limits: a change with no *known* bug may still have one, and a model may remember the history of a public repository.

## Closing a gap

```bash
aftershock drill --json report.json
aftershock close --from report.json
```

Close looks at each fix that nothing noticed, and writes a test where one is worth having:

1. **Claude Sonnet 5.6 reads the fix** and decides whether undoing it is a bug someone would notice. Many leads are only new wording, types or tidying, so expect it to skip most of them. It gives its reason each time.
2. **Claude Haiku 5.5 writes a test**, and repairs it from the real test output if it doesn't work. Sonnet takes over after three tries.
3. **Running it decides.** The test must fail 3 of 3 times with that fix undone, for the right reason, and pass 3 of 3 times on today's code. It must also:
   - give the same results after an edit that only adds comments, so it isn't counting lines or reading your source as text
   - not depend on something the fix added, which would only show that the code is new
   - do the same job inside your whole test run, without upsetting any other test

Proven tests are left in your working copy, beside the nearest test your project really runs. Nothing is committed and no file is replaced. Read them before you keep them: proven means the test catches the bug, not that you want it.

It needs `ANTHROPIC_API_KEY`, and asks before it sends anything. It sends the fix, the files the fix changed, the two nearest tests and their setup file, and what the new tests print when they run. Use `--fix <commit>` for a single fix, and `--limit` for how many to try (default 10). If a model call fails, the other gaps go on. With a report from an older commit, gaps that your tests catch by now are left out.

You can also write the test yourself, with no key:

```bash
aftershock prove --today --fix <commit> --test tests/test_refund.py
```

## Options

| Option | |
|---|---|
| `--repo`, `--head`, `--dir` | The repository, the commit to test (default `HEAD`), and a folder inside a monorepo |
| `--limit 30` | How many fixes to undo. Half have a test of their own, half don't |
| `--minutes` | Start no new replay after this many minutes, and report what was done |
| `--commits 2000` | How far back to look |
| `--parallel` | Runs at once. Each may use 2 CPUs and 4 GB of memory |
| `--install`, `--framework` | Override what was detected. The same keys work in `.aftershock/config.yaml` |
| `--trace` | Find the change that introduced each proven bug |
| `--reviewer`, `--reviews 10`, `--yes` | Test a reviewer, on how many bugs, without asking first |
| `--json report.json` | Save the full result |

Exit code 0 means the drill ran, whatever it found. 2 means it could not run.
