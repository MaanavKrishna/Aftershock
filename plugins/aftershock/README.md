# Aftershock for Claude Code

Find the bugs you already fixed that could come back without any test noticing, and get a proven test for each.

Coding agents edit old fixes without knowing the bug behind them. This plugin tells your agent when it does, brings your repository's old bugs back one at a time to see what notices, and proves the tests your agent writes. It needs no account and no API key.

## What you get

| | |
|---|---|
| `/aftershock:drill` | Brings past bugs back into today's code and says which ones no test would notice |
| `/aftershock:close` | Writes the missing test for a gap, and keeps it only when it is proven |
| `check_change` | Says which of the lines you changed were put there by a past bug fix |
| `search_incidents`, `get_incident` | Past bug fixes, and what each one changed and why |
| `start_run`, `get_run`, `stop_run` | Drills and proofs, which take minutes |

A test counts as proven when it fails 3 of 3 times with the fix undone and passes 3 of 3 times on today's code. A model never decides that. Only running the test does.

## Install

```bash
claude plugin marketplace add MaanavKrishna/Aftershock
```

```bash
claude plugin install aftershock@aftershock
```

## What it needs

- git, and Node.js 20 or later
- Docker, for drills and proofs. Looking things up works without it
- A project tested with pytest, Vitest or Jest

## What it does on your machine

- It reads your repository's git history. It never changes your files, commits or pushes. Your agent writes the test, and you commit it.
- Your project's code runs only in Docker. The network is on while dependencies install and off while tests run. Nothing from your environment goes in.
- The last drill's report is kept inside `.git`, so it is never committed.
- It sends nothing anywhere itself. Your agent sees what the tools return, so that text goes to the agent's model, as with any tool.

It can't tell you that code is safe. It only knows bugs that were fixed before.

`server/aftershock-mcp.mjs` is built from [the source](https://github.com/MaanavKrishna/Aftershock/blob/main/cli/mcpServer.ts) with `npm run build:plugin`, and CI checks that the two match.

[Documentation](https://aftershock-mk.vercel.app/docs/agents) · [Security](https://github.com/MaanavKrishna/Aftershock/blob/main/SECURITY.md) · [Apache 2.0](https://github.com/MaanavKrishna/Aftershock/blob/main/LICENSE)
