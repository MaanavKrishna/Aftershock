# API and CLI

## HTTP API

Authenticate with `Authorization: Bearer as_live_…` (Settings → API tokens) or a browser session. Tokens are **read only** or **read and write**; POST endpoints need write access and answer 403 otherwise. Limit: 120 requests per minute per caller.

| Method | Path | |
|---|---|---|
| GET | `/api/v1/incidents` | Incidents and their status |
| POST | `/api/v1/incidents` | Create: `{ title, repository, trigger?, observed?, expected?, fix? }` |
| POST | `/api/v1/incidents/:number/verify` | Start time travel (needs a linked fix) |
| GET | `/api/v1/incidents/:number/evidence` | Signed evidence bundle for audits ([Audit evidence](evidence.md)) |
| GET | `/api/v1/runs/:id/evidence` | One time-travel attempt with its full log (`evidence.json`) |
| GET | `/api/health` | Service and database status for uptime monitors (no auth) |
| GET | `/.well-known/aftershock-jwks.json` | Public keys for verifying evidence (no auth) |
| GET | `/api/badge/:owner/:repo.svg` | README badge for a public repository (no auth; turn on **Public README badge** in Labs). Private and unknown repositories answer 404 |
| POST | `/api/mcp` | MCP server for coding agents ([Coding agents](agents.md)) |
| GET | `/api/v1/memory` | Admitted tests with health and guard counts |
| GET | `/api/v1/lessons` | `LESSONS.md` for coding agents |
| POST | `/api/v1/checks/report` | Results from your own runner (below) |
| POST | `/api/v1/drills` | What a drill or `aftershock close` found (below) |
| GET | `/api/v1/audit?format=csv\|json` | Audit log export, owners and admins or a write token ([Operations](operations.md)) |
| GET | `/api/v1/export` | Everything in the workspace as JSON |

### `POST /api/v1/drills`

`aftershock drill --upload` and `aftershock close --upload` call this for you. It takes no code and no test output. The body is at most 1 MB and 200 fixes, and every commit id is written in full. Unknown fields are dropped.

```json
{
  "kind": "drill",
  "repository": "acme/shop",
  "head": "<40 characters>",
  "framework": "pytest",
  "startedAt": "2026-12-20T10:00:00.000Z",
  "minutes": 6.5,
  "searched": { "commits": 214, "fixes": 31, "movedOn": 6, "shallow": false },
  "suite": { "tests": 148, "steady": 146, "types": "mypy" },
  "results": [
    { "sha": "<40 characters>", "title": "Fix negative total", "date": "2026-05-01", "pr": 7, "files": ["shop/cart.py"],
      "outcome": "own-test", "proven": true, "by": ["tests/test_cart.py::test_total"], "noticed": 1 }
  ]
}
```

`outcome` is `through`, `lead`, `own-test`, `tests`, `types` or `unclear` ([what they mean](drill.md)). Optional: `dir` for a folder of a monorepo, `planned` when time ran out, and `reason` on an unclear result. The answer is `{ id, url, duplicate }`, with 201 for a new drill and 200 for one that was already there. A drill is the same when its repository, commit and start time are.

```json
{ "kind": "close", "repository": "acme/shop", "results": [{ "sha": "<40 characters>", "status": "closed", "test": "tests/test_total.py" }] }
```

`status` is `closed` (with `test`), `caught`, `skipped` (with `reason`) or `open`. The answer is `{ recorded, unknown }`. Fixes that are in no uploaded drill count as unknown and aren't stored.

Errors come as `{ error }`: 404 when the repository isn't in the token's workspace, 413 when the body is too large, 422 when a field is wrong.

Webhooks: `/api/webhooks/github` (each delivery id is handled once; repeats answer `duplicate delivery`), and `/api/webhooks/<source>?workspace=<login>` for alert sources (see [Integrations](integrations.md)).

## Command line

It is [one file to download](start.md). `aftershock <command> --help` lists every option.

| Command | |
|---|---|
| `prove --fix <sha> --test <file> [--repo .] [--runs 3]` | Time travel your own test locally in Docker |
| `check [--head HEAD] [--tests tests/aftershock]` | Run every memory test at a commit in Docker |
| `check --in-place --pr <n> --report` | In CI: run in the current checkout and report to Aftershock |
| `verify INC-12` | Start a hosted time travel |
| `drill`, `close`, `prove --today` | Bring back past bugs and write the missing tests ([The Drill](drill.md)) |

Options: `--framework pytest|vitest|jest|go|junit|rspec|playwright`, `--install "<command>"`. Exit codes: `0` safe or proven, `1` recur, `2` inconclusive or unproven. `--report`, `--upload` and `verify` read `AFTERSHOCK_URL` and `AFTERSHOCK_TOKEN`.

## Running checks on your GitHub Actions

Set the repository's runner to **Actions** under Repositories, add `AFTERSHOCK_TOKEN` as a repository secret, then:

```yaml
name: Aftershock
on: [pull_request]
jobs:
  guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: MaanavKrishna/Aftershock/action@v0.4.0
        with:
          token: ${{ secrets.AFTERSHOCK_TOKEN }}
          install: pip install -r requirements.txt pytest   # or: npm ci
```

The token needs write access. Options are in [action/README.md](../action/README.md).

Results complete the same GitHub check and comment as sandboxed runs.

`check` also says which past bug fixes wrote the lines a change removes or edits, and with `--report` the comment shows them in a folded section. That needs the whole history (`fetch-depth: 0`) and never changes the verdict or the exit code.

## `.aftershock/config.yaml`

Optional. When present on the default branch it overrides the repository's settings for time travel and pull request checks:

```yaml
framework: pytest            # pytest | vitest | jest | go | junit | rspec | playwright
runner: sandbox              # sandbox | actions
install: pip install -r requirements.txt
test_dir: tests/aftershock
check:
  mode: blocking             # blocking | advisory
  runs: 3
incidents:
  issue_label: incident
packages:                    # monorepos; see docs/languages.md
  - path: services/api
    framework: go
    install: go mod download
```
