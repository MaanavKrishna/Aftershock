# Architecture

One Next.js 16 (App Router) application. Pure decision logic is separated from I/O so the rules that matter — what counts as proven, what counts as a recurrence — are small, readable and unit-tested.

```
                ┌──────────── Next.js app (Vercel) ────────────┐
 GitHub ──────► │ /api/webhooks/github   ─┐                    │
 Alerts ──────► │ /api/webhooks/<source>  ├─► lib/workflows ───┼──► Runner (Vercel Sandbox / Docker)
 (9 sources)    │ lib/integrations        ┘     │              │        one VM per run, no secrets
 CLI / CI ────► │ /api/v1/*                     ▼              │
 Browser ─────► │ app/(app) pages ──► lib/db ──► Postgres      │──► Model (Claude / AI Gateway / custom)
                └──────────────────────────────────────────────┘
```

## Flows

**Time travel** (`lib/workflows/timeTravel.ts`)
1. Resolve the fix commit and its parent (`lib/git/source.ts`: the GitHub REST API for GitHub repositories, the git CLI for local paths). A root commit or unknown SHA leaves the incident in *Awaiting fix* with a reason.
2. Read context: the fix diff, the changed files at the parent, test setup files, the nearest tests.
3. Draft a test (`lib/model/draft.ts`). Output is validated: one file, under the test folder, the right framework, a real test, balanced code. Model timeouts and rate limits are retried with back-off (`lib/model/retry.ts`).
4. Run it three times on the parent. Anything but three failures stops here: passing means *rejected* and feeds back into the next draft; errors mean *unproven* and end the run.
5. Run it three times on the fix. `lib/domain/admission.ts` decides.
6. On *proven*: store the memory test, open a bot PR, then start Epicenter and the retro-check.

**Pull request check** (`lib/workflows/prCheck.ts`)
1. Select memory tests: every test whose watched files the PR changes, plus any the model triage adds (`lib/domain/relevance.ts`).
2. Pick the runner (`lib/runner/select.ts`): sandbox, the team's GitHub Actions, or *unavailable* when the sandbox allowance is spent.
3. Run each test three times on GitHub's test merge commit (the PR merged into its base, as CI does), or on the head when the PR conflicts; `lib/domain/verdict.ts` decides per test and overall.
4. Update the GitHub check run and the single PR comment.

**Epicenter** (`lib/workflows/epicenter.ts`) gallops back through first-parent history until the test passes, or until the code it tests does not exist yet, then binary-searches the boundary (`lib/domain/epicenter.ts`, capped at 12 runs). It can be re-run from the incident page.

**Daily** (`lib/workflows/daily.ts`, started by the daily cron) re-checks each memory test once on the default branch as its own step (`lib/workflows/nightly.ts`) and keeps 14 nights of health.

Each workflow is a deterministic `"use workflow"` function calling `"use step"` functions. On Vercel the Workflow SDK makes them durable; locally and in tests the same code runs in-process (`lib/workflows/start.ts`).

## Code layout

```
app/(site)/            public site: home, product, pricing, security, evidence, docs, changelog
app/(auth)/            sign in
app/(app)/             product: overview, incidents, time travel, memory, pull requests, insights,
                       repositories, integrations, settings, onboarding
app/(app)/actions/     server actions, one file per topic (integrations, notifications and Ask keep
                       theirs beside their page); shared.ts holds what they share
app/report/            read-only reliability report behind a secret link
app/.well-known/       public keys that verify evidence bundles
app/api/auth/          GitHub OAuth, demo sign-in, workspace switch, sign out
app/api/webhooks/      GitHub and every alert source (signature- or token-verified, rate-limited)
app/api/v1/            HTTP API (token or session)
app/api/mcp/           MCP endpoint for coding agents
app/api/badge/         public README badge
app/api/health/        health check
app/api/cron/          nightly re-check
components/ui/         Pill, Card, Button, Field, Strip, Logo
components/app/        sidebar, top bar, shared rows, settings tabs, insights charts
components/site/       marketing header/footer, hero, pricing
components/motion/     motion setup (respects reduced motion) and the proof replay
lib/domain/            verdicts, admission, relevance, fault lines, epicenter, lessons, ids
lib/db/                Drizzle schema, client (Neon or PGlite), demo seed
lib/db/queries/        workspace-scoped queries, one file per topic, put together by scoped() in scope.ts
lib/auth/              sessions (jose), GitHub OAuth, roles, API tokens
lib/runner/            Runner interface; Docker and Vercel Sandbox; JUnit parsing; framework adapters
lib/git/               commit resolution, file reads and history via the GitHub API or git CLI
lib/model/             provider config, fencing of untrusted text, prompts, validation, drafting, triage
lib/github/            App client, REST calls, webhook routing, comments, bot PRs, suggestions
lib/integrations/      source registry (sources.ts), signatures, receive() and intake
lib/workflows/         time travel, PR check, suggested fix, epicenter, retro-check, nightly
lib/timetravel/        what the workflows depend on (runner, drafter, bot PR, tokens), which tests replace
lib/incidents/         creating incidents, linking similar past ones, suggesting a merged PR as the fix
lib/config/            reads .aftershock/config.yaml from a repository
lib/evidence/          evidence bundles: collecting, canonical JSON, Ed25519 signing and verifying
lib/notify/            activity feed, notification outbox, Slack and webhook delivery, weekly digest
lib/data/              audit entries, deletion of incidents, repositories, workspaces and accounts, CSV
lib/billing/           plans and their allowances, metering of sandbox time
lib/mcp/               MCP server: JSON-RPC messages and the tools it offers
lib/drill/             the Drill: undoes past fixes in today's code and reports what notices
lib/history/           finds likely past fixes, and the tests that came with them, in git history
lib/reviewers/         tests an AI reviewer on past changes that introduced a bug, mixed with good ones
lib/docs/              renders docs/*.md and CHANGELOG.md for the site
lib/net/               outbound requests that refuse private addresses
lib/obs/               one-line JSON logs and request ids
lib/http/              absolute URLs, rate limiting
cli/                   aftershock CLI (bundled with esbuild)
action/                GitHub Action that runs a pull request's memory tests, with the bundled CLI
scripts/               database migrations, demo-data removal, sandbox snapshot clean-up, Vercel build
drizzle/               SQL migrations
tests/unit/            unit tests, in folders that mirror lib/
tests/integration/     tests of several parts together, with an in-memory database; no Docker
tests/docker/          tests that run real containers; skipped when Docker isn't running
tests/support/         helpers the tests share: fixture repositories and workspaces
tests/fixtures/        sample test reports
e2e/                   Playwright tests of the whole app
```

## Lists and paging

Long lists use keyset paging on the scoped API: `incidentPage`, `checkPage`, `memoryPage` and `auditPage` each return `{ rows, nextCursor }`. The cursor is opaque (base64url of the list kind, the last row's sort key and its id), so a page continues strictly after the last row it showed: rows added meanwhile never repeat or hide others, and ties on a timestamp are broken by id. Limits are clamped to 1–200; a malformed cursor, or one from another list, starts again from the first page. The latest attempt per incident (`DISTINCT ON`) and the latest check per pull request (`NOT EXISTS` a newer one) are chosen in SQL, so a page costs the same however much history there is. The Overview reads `overviewSummary()`: one row of counts plus short lists, fetched in parallel. The older `incidentRows`, `checks` and `memory` return every row and stay for existing callers.

## Security model

- **Isolation**: every run is a fresh microVM (or container locally). Dependencies install with network; the network is cut before tests run. No secrets enter a run.
- **Least privilege**: runners clone with read-only, single-repository tokens. The app writes only `aftershock/*` branches.
- **Untrusted input**: incident text, postmortems, code and diffs reach the model inside random-nonce fences; model output is validated and only ever written to the test path.
- **Tenancy**: every query goes through `scoped(workspaceId)`; API tokens are stored as SHA-256 hashes; model keys and webhook secrets are encrypted with AES-256-GCM.
- **Webhooks**: HMAC signatures are verified in constant time before anything is parsed or stored.
- **Sessions**: sign-in cookies carry a server-side session id; sessions expire (14 days idle, 30 days total), can be revoked, and every request re-checks workspace membership.
- **Browser**: signed-in pages send a nonce-based Content Security Policy with `strict-dynamic`; public pages a strict static one.
- **Replays**: GitHub deliveries are recorded by id and handled once; other sources are replay-window checked.
- **Abuse**: per-caller rate limits on webhook and API routes; custom model endpoints must be public `https://` hosts.
