# Your first drill

Bring your project's old bugs back, one at a time, and see what notices. It takes one download, and it needs no account and no AI key.

## What you need

- **Docker**, running.
- **Node.js 20 or later**, to run the command itself.
- **A project tested with pytest, Vitest or Jest**, cloned with its whole history. In a shallow clone, run `git fetch --unshallow` first.

## Run it

```bash
curl -fsSL https://aftershock-mk.vercel.app/aftershock.mjs -o ~/aftershock.mjs
```

```bash
cd your-project
node ~/aftershock.mjs drill
```

It is one file, built from [the source](https://github.com/MaanavKrishna/Aftershock) with every release. Its [checksum](https://aftershock-mk.vercel.app/aftershock.mjs.sha256) is beside it. The rest of these pages write `aftershock` for `node ~/aftershock.mjs`. To type that yourself:

```bash
alias aftershock="node ~/aftershock.mjs"
```

It isn't on npm yet, so don't install a package of that name.

## How long it takes

Mostly as long as your tests take, several times over. In [our own runs](https://aftershock-mk.vercel.app/bench), projects with quick tests were done within a few minutes, and slow ones took up to half an hour. For a first look, ask for less:

```bash
aftershock drill --limit 5 --minutes 10
```

Your working copy isn't touched. The drill reads your last commit and works on copies inside Docker, with the network off while tests run.

## Read the result

This is what it printed for marshmallow:

```
Brought back 16 past fixes' bugs, one at a time.
4 fixes could be undone without anything failing. These are leads, not proven bugs.
10 bugs would be caught, but only by the test written for them.
1 bug would be caught by your other checks.
1 could not be judged.
```

Start with the ones nothing noticed. Many only changed wording or types, and don't need a test. [What each result means](drill.md#what-the-results-mean) has the rest, and [every project we ran](https://aftershock-mk.vercel.app/bench#projects) shows what to expect.

## Then

- **Get the missing tests.** [Close](drill.md#closing-a-gap) writes one for each gap that matters, with your own Anthropic key. Or your coding agent writes it, and Aftershock proves it, with [the plugin](agents.md).
- **Keep the results.** `--upload` sends names and counts, never code, to [your team's Drills page](drill.md#seeing-results-in-aftershock).
- **Guard new incidents.** Install [the GitHub App](quickstart.md), and each production bug leaves a proven test behind.

## If it stops

| It says | Do this |
|---|---|
| Docker isn't running | Start Docker and try again |
| Installing failed | Give the command your project needs: `--install "make deps"` |
| None of your tests pass in a clean copy | They may need a service or the network, which runs don't have. Try one package with `--dir` |
| Breaking your code on purpose made no test fail | Your tests use a built copy. Add the build to `--install` |
