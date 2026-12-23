# Changelog

All notable changes to Aftershock are recorded here. Versions follow [Semantic Versioning](https://semver.org/).

## [0.4.0] — 2026-12-24

Try it with one download, look at 17 real drills first, and get answers an agent can rely on.

### For coding agents
- **`check_change` tells the whole story.** It says how many past fixes a change touches, not only the first 12, and gives the rest page by page. In a shallow clone it says that older fixes can't be seen, instead of "nothing to do".
- **It is much faster.** Only the commits behind the changed lines are looked at. In a repository with a long history, a check that took 35 seconds takes a fraction of one.
- **Search finds more.** Word endings, absolute paths and pull request numbers work. When nothing has every word, it shows what comes closest and says so.
- **Runs can be stopped** with `stop_run`, and clients that support MCP tasks follow and cancel them by themselves. A run is only said to have started when Docker is there.
- **Old drills say how old they are,** and a gap closed with a proven test is no longer offered again.
- The local server can be started in any folder of the repository.
- Clients that show their model only the structured half of an answer now get the note that the text is information, not instructions. Lists are shorter.

### Website and docs
- **Trying it takes one download.** The command line is one file at `/aftershock.mjs`, built with every deployment, with a checksum. No clone and no install of the whole app.
- **[17 real drills to look at](https://aftershock-mk.vercel.app/bench)** before you run your own: every old bug we brought back in each project, what noticed, and what became of the ones nothing did.
- **The docs start with your first drill:** what you need, how long it takes, how to read the result and what to do when it stops. Commands have a copy button.
- Claims that were too short to be right now say the whole thing: what `--upload` sends, what needs a key, and how the fixes in our results were picked.

### The app
- **Setup reaches every step.** Continue on the fourth step used to finish setup, so nobody saw "First drill". It now comes second.
- **Drills are part of the app:** open gaps are counted in the sidebar and on the Overview, and wait there as decisions. A team that has only run drills finds its way around. Ask sends questions about old bugs to Drills.
- **"Recurrences blocked" counts only pull requests that were really stopped:** in blocking mode, and not overridden. Older checks didn't record that, so **the count starts again at zero**, and Insights says how many older results it leaves out. Warnings are called warnings in the activity feed.
- What happens when sandbox hours run out is described the same way everywhere, as it really works.
- Files are listed as fault lines only with two or more incidents behind them.
- Small screens and keyboards: nothing is cut off at 320 pixels, statuses stay readable on phones, and focus moves on, with an announcement, after a gap is dismissed.

### Command line
- `aftershock --help`, `aftershock <command> --help` and `aftershock --version`.

## [0.3.0] — 2026-12-23

Find the old bugs that could come back without anyone noticing, and get a proven test for each. The Drill and Close run on your own machine, coding agents get a plugin and a local server, and the website shows the evidence, with what failed.

### Added: the Drill
- **`aftershock drill`** brings your repository's own past bugs back into today's code, one at a time, and shows what notices: other tests, the type checker, only the test written for that bug, or nothing. It runs locally in Docker with no network, and needs no account or AI key. pytest, Vitest and Jest for now.
- **`--trace`** also proves which past change introduced each bug, by running its test on older code.
- **`aftershock prove --today`** proves a test for a gap: it must fail with that fix undone and pass on today's code, three times each.
- **`--reviewer`** shows an AI reviewer the real changes that introduced past bugs, mixed with changes that have no known bug, and reports what it noticed and its false alarms. Works with Claude or any reviewer that has a command. Nothing is sent before you confirm. See [the Drill](docs/drill.md).

### Added: Close
- **`aftershock close`** writes the missing test for each gap a drill found. Claude Sonnet 5.6 decides which gaps are worth a test, Claude Haiku 5.5 writes, and a test is kept only if it fails 3 of 3 times with the fix undone and passes 3 of 3 on today's code. It must also survive an edit that only adds comments, not lean on code the fix added, and do its job inside the whole test run.
- It asks before it sends anything, leaves the tests in your working copy, and never commits or replaces a file.

### Added: for coding agents
- **A Claude Code plugin** with `/aftershock:drill` and `/aftershock:close`. Your agent writes the test and Aftershock proves it, so there is no account and no model key.
- **A local MCP server** (`aftershock mcp`) for any other client. `check_change` says when an edit touches lines that a past bug fix put there.
- **The hosted MCP server** now has the same five tool names. The older names still answer in this version. See [Coding agents](docs/agents.md).

### Added: drills in the app and on pull requests
- **A Drills page** shows each old bug rising through your checks, and where it stopped. Bugs that nothing noticed come first, each with the command that closes it. Dismiss the ones that never were bugs, with a reason. Send a drill with `aftershock drill --upload`: names and counts are sent, never code or test output.
- **Why these lines are here:** when a pull request edits lines that a past bug fix put there, Aftershock's comment says which fix and when. It informs and never changes the result. Needs the GitHub Action and a full clone.

### Added: the evidence
- **[bench/](bench/README.md)** has every past fix we undid in 20 public projects, what noticed, every test Close wrote and every reason it skipped one, with the pass marks we set first and the ones we missed.

### Fixed: results that could be wrong
- **False "Proven":** a test that failed before the fix only because it called something the fix added (a function, module, export or new argument) is no longer admitted, in the app and in `aftershock prove`. The next draft is told why. Existing tests proven that way are marked **Needs re-proof** in the weekly check.
- **Missed recurrences:** `'NoneType' object has no attribute …`, or a method called on the wrong kind of value, could be read as "this branch predates the code" and end *Inconclusive*. They now fail the check when the behaviour really broke.
- **Repositories whose default branch isn't `main`:** the default branch is now recorded and followed, so nightly checks and test pull requests work on them.
- **Large pull requests:** every page of changed files is read, and renamed files match under their old name too. Past GitHub's own limit the check is *Inconclusive*, never green.
- **Evidence** records the commits each attempt really ran on. Attempts from before this release say "commit not recorded".
- A failed or impossible retry no longer un-proves an incident that already has a proven test.
- GitHub rate limits and outages are reported as errors, never as "the commit or file is missing". Epicenter no longer mistakes a cut-off history for the first commit.
- **Jest and Go reasons:** Jest failures now show what went wrong instead of the last line of the stack, and Go failures and compile errors show the real message instead of "Failed". Playwright tests that throw count as failures.
- Deleting, renaming or rewriting a memory test in a pull request can't turn an Actions check green. Results count for the commit that produced them, and tests in a monorepo package are matched by their full path.
- An interrupted backfill picks up where it stopped. When a newly proven test re-checks open pull requests, merge-queue checks are left alone.

- **Large test suites in the Drill:** a run killed for using too much memory is repeated with more, up to half of your machine's.
- **Long failure messages** no longer stop GitHub Actions from reporting a recurrence. The server also accepts them from older versions of the action.
- **Which fix wrote a line** is now right when the fix wasn't the last commit on its branch.

### Security
- **Test output can't write into our pull request comments.** A failing test could close the code block it was shown in and add its own headings and links.
- Tests run by the GitHub Action no longer get Aftershock's API token, and a crafted test report can't stall the server.
- **The hosted MCP server is out of Labs.** It answers for every workspace, still only to an API token you create.
- The MCP endpoint accepts API tokens only, not a signed-in browser session, and refuses requests from other websites.
- Requests with unknown API tokens are limited per address, without locking out tokens that work.
- Changing the model provider, or a custom model address, removes the saved key, so it is never sent to a different service.

### Changed
- **Claude is the default model** when `ANTHROPIC_API_KEY` is set: Haiku 5.5 for everyday work, Sonnet 5.6 when a first draft fails and for suggested fixes. Replies that are refused or cut off count as no draft. AI Gateway, custom endpoints and servers with only `MODEL_API_KEY` keep working.
- **More repositories install by themselves:** pnpm, Yarn, Bun, uv and Poetry lockfiles, test extras and dependency groups, and projects that take their version from git.
- **Website and README** rebuilt around Drill, Close and Guard, with a new results page that counts from the files in `bench/`. The page about other tools no longer makes claims about them that we couldn't back up.
- **Pricing:** the hosted app is free during the beta. The planned price is gone.
- **Dependencies:** Next.js 16.5.3, Workflow SDK 5.13, PGlite 0.6 and the rest of the minor and patch updates. No known vulnerabilities, critical ones in development tools included.

## [0.2.2] — 2026-11-17

A new design system, Fault Line, and a rebuilt website and app on top of it. Plus faster lists, an audit log export and a stricter CI.

### Design
- **Fault Line:** quiet surfaces in three levels, Geist type, one interactive accent (signal blue) and colour kept for verdicts (proven, recur, safe, inconclusive, flaky). Every verdict has an icon, a word and a tint, and every text colour meets WCAG AA on every surface in light and dark. Spec in [docs/design-system.md](docs/design-system.md); every token and component on [/styleguide](https://aftershock-mk.vercel.app/styleguide).
- **Website:** a seismic hero (a trace that spikes at the incident and settles green once the test is proven), a proof grid, a replayed real proof, and rebuilt product, agents, evidence, integrations, pricing, security, compare, changelog and docs pages. Effects are marketing-only and switch off for reduced motion.
- **App:** a translucent sidebar that becomes an icon rail on tablets, a ⌘K palette across actions, pages, repositories and incidents, a proof timeline on every incident (the incident, the commit where the test fails, the fix where it passes), a pull request check card, a memory table, chart frames on Insights with data tables for screen readers, and settings split into tabs. Loading skeletons per page and a not-found page for unknown incidents and pull requests.
- One set of components in `components/ui` replaces two older ones; no page uses raw colours, pixel font sizes or one-off radii.
- **README** rebuilt around generated graphics (`.github/readme/build.py`) and real screenshots.

### Performance
- Incident, pull request, memory and audit lists are paged with stable cursors, and pick the latest attempt or check per item in SQL instead of loading everything.
- Overview loads in one parallel batch; Insights and the sidebar counts run their queries in parallel, and the sidebar no longer holds up the page.

### Product
- **Audit log export** as CSV (safe to open in a spreadsheet) or JSON, at `GET /api/v1/audit` and from Settings → Audit log, for owners and admins.

### Reliability and security
- Every write from the app goes through the workspace scope, and a check override is recorded in one transaction.
- Production builds start workflows through the Workflow SDK, which fixes backfill and other workflows on self-hosted `next start`.
- Next.js 16.4.6 and the rest of the minor and patch updates; `diff` 9; the unused `lucide-react` is removed; Node is pinned to 22.

### CI
- End-to-end tests run against the production build, so the strict Content Security Policy is tested as shipped. Superseded runs on branches are cancelled, Playwright browsers are cached, traces are uploaded when a test fails, and dependencies are audited.
- Dependabot groups production and development updates, keeps `@types/node` on the runtime's major and holds TypeScript below 7 until Next.js supports it.
- Tests: 450 unit and integration tests (up from 405), including GitHub OAuth, retro-check, the safe runner, paging and the audit export.

## [0.2.1] — 2026-10-28

A hardening release: sign-in, webhooks and data integrity, after a full architecture and security review. Everyone is asked to sign in once more after upgrading.

### Security
- **Server-side sessions:** each sign-in is a session that can be listed and revoked (Settings → Sessions), with a 14-day idle and 30-day absolute expiry. Signing out ends the session, and "Sign out everywhere else" ends the others.
- **Membership is re-checked** on every request, so someone removed from a workspace loses access at once.
- **Content Security Policy** with a per-request nonce on signed-in pages, and a strict static policy on public pages.
- **GitHub deliveries are handled once**, by delivery id, so a replayed or retried delivery can't start work twice. Deliveries over 25 MB are refused.
- **Rate limits** count failed webhook attempts per address and valid alerts per workspace separately, so a noisy source can't lock out a real one.
- **Custom model endpoints** are resolved and checked for private, loopback and metadata addresses before every call.
- Ask Aftershock questions are capped in length.

### Reliability
- **Race-safe incident numbers:** alerts arriving at the same moment no longer collide or get lost, and a repeated alert is de-duplicated by its fingerprint.
- **Sandbox quota** is enforced for every run type; when capacity is used up, runs end as *Inconclusive* with the reason, and a failed install-snapshot save falls back to an uncached run.
- Archived repositories and superseded incidents are skipped by nightly checks.
- **Health endpoint** `GET /api/health` for uptime monitoring.
- Database indexes for every frequent lookup.

### Product
- **Edit details** on an incident: title, trigger, observed, expected and fix can be corrected after recording.
- The MCP `list_lessons` tool returns the lessons themselves, not only a count.
- "Try the sample" pre-fills the public sample repository, MaanavKrishna/aftershock-sample.
- Final privacy policy and terms.

### Maintenance
- Dependabot for npm and GitHub Actions.
- Migrations `0012_integrity_indexes` and `0013_sessions_deliveries` run automatically on deploy.

## [0.2.0] — 2026-10-25

Incident memory goes beyond Python and TypeScript, reaches the tools teams already use, and proves it is still working. The website and app are redesigned.

### Proof
- **Still guarding:** weekly, each fix is undone on today's default branch and its test must fail again; tests are marked *Weak* or *Drifted* when they no longer would (Labs).
- **Test strength:** mutation testing of the fixed lines measures how precisely a test pins down its fix (Labs).
- **Several proven tests per incident**, each proven on its own, for example a unit test and an API test.
- **Languages:** Go, Java and Kotlin (JUnit with Maven or Gradle), Ruby (RSpec) and Playwright browser tests, each proven in Docker (Labs). Monorepo packages via `packages:` in `.aftershock/config.yaml`.
- **Install cache:** trusted runs snapshot installed dependencies so later runs skip the install (Labs).

### Guard
- **Recurrence risk** on every pull request check, even when no test runs.
- **Merge queue** checks on the merge-group commit (Labs).
- **Seen it before:** new incidents are linked to past ones they resemble; merged pull requests that change the files an open alert points at are suggested as its fix.
- Flaky tests are quarantined after repeated failures and released after seven green nights.

### Integrations
- incident.io, Linear, Rootly, Opsgenie, Datadog, Jira and a generic Standard Webhooks endpoint, alongside Sentry and PagerDuty (Labs). Replay window, size caps and constant-time verification for every source.
- **Notifications** to Slack and signed outbound webhooks, with retries, auto-disable and a weekly digest (Labs).
- **GitHub Action** `MaanavKrishna/Aftershock/action` runs checks on your own runners.
- **MCP server** for Claude Code, Cursor and Copilot (`check_change`, `ask`, lessons and incidents), and lessons synced into `AGENTS.md` by pull request (Labs).
- **README badge** for public repositories (Labs).

### Insight and evidence
- **Insights:** proof rate, time to proof, recurrences blocked, test health and strength, fault lines and an 8-week trend, with a shareable read-only reliability report.
- **Ask Aftershock:** questions answered only from your incidents, always with citations.
- **Signed audit evidence:** Ed25519 over RFC 8785 JSON, with a public JWKS, for SOC 2 and DORA.
- Backfill: import up to 25 closed incident issues at once.

### Platform and trust
- Read and write API token scopes; audit log; deletion of incidents, repositories, workspaces and accounts; 30-day retention; uninstall purge.
- Plans and active-committer metering; every run type counts toward sandbox hours; automatic fallback to GitHub Actions at the limit.
- Structured logs, feature flags, an operator kill switch, a public threat model and operations runbook.
- **Self-hosting** with Docker Compose.

### Design
- New design system (DS 2) with light and dark themes, and a rebuilt website: proof replay, product tour, agents, evidence, integrations, compare, pricing, security, changelog, and multi-page docs with search. Accessibility checked with axe in both themes.
- App redesign: dark mode, ⌘K command palette, activity inbox, mobile navigation, animated proof cells and a searchable log viewer.

## [0.1.0] — 2026-10-24

First public release. Live at https://aftershock-mk.vercel.app.

### Incidents
- Capture from labelled GitHub issues (Trigger / Observed / Expected sections are split out), pasted postmortems (the model extracts the fields and the repository), a form, or signed Sentry and PagerDuty webhooks.
- Incidents without a fix wait in *Awaiting fix*; merging a pull request that mentions `INC-n`, or closing the issue with a pull request, starts time travel.

### Time travel
- A model drafts one test in the repository's framework (pytest, vitest or jest) and style.
- The test is admitted only if it fails 3/3 on the commit before the fix and passes 3/3 on the fix, in an isolated Vercel Sandbox microVM (Docker locally). Rejected drafts are redrafted with the failure as feedback.
- Proven tests are proposed to the repository in a bot pull request with a `.aftershock/incidents/INC-n.yaml` record.

### Guard
- Every pull request runs the relevant memory tests on GitHub's test merge commit and gets one check run and one comment: *Recur*, *Safe*, *Inconclusive* or *Skipped*.
- Suggested fixes are posted only after passing every memory test for the repository.
- Retro-check runs a newly proven test against every open pull request.
- Epicenter bisects history to find the commit and pull request that introduced the bug.
- Nightly re-checks track test health (Healthy, Flaky, Failing on main) and export `LESSONS.md` for coding agents.

### Platform
- One GitHub App for sign-in and repository access; organisation members join installed workspaces on sign-in.
- HTTP API, `aftershock` CLI, and a GitHub Actions runner mode.
- Pluggable model: Muse by default, Vercel AI Gateway, or any public OpenAI-compatible endpoint.
- Next.js 16, Neon Postgres, Vercel Workflow and Vercel Sandbox; runs on Vercel's free tier.

[0.1.0]: https://github.com/MaanavKrishna/Aftershock/releases/tag/v0.1.0
