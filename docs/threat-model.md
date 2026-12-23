# Threat model

What Aftershock protects, from whom, and how. Every release is reviewed against the checklist at the end.

## Assets

| Asset | Where it lives | Why it matters |
|---|---|---|
| Customer source code | GitHub; copied into a sandbox for one run | Confidentiality of the customer's product |
| GitHub App private key, webhook secret | Vercel environment | Full access to every installation |
| Installation tokens | Minted per run, one hour, `contents: read`, one repository | Read access to one repository |
| Session secret, encryption key | Vercel environment | Forging sessions, decrypting stored secrets |
| Model keys, integration signing secrets | Postgres, AES-256-GCM encrypted | Spending the customer's model budget; forging alerts |
| API tokens | Postgres, SHA-256 hash only | Workspace-wide API access |
| Incidents, proofs, evidence | Postgres | Integrity of the record auditors rely on |
| Sandbox minutes | Vercel account | Cost and availability |

## Actors

- **Workspace members**: authenticated through GitHub; roles owner, admin, member.
- **Other tenants**: authenticated users of a different workspace.
- **Anonymous internet**: hits public pages, webhooks, badge, MCP and API endpoints.
- **Untrusted content authors**: anyone who can write an issue, alert, postmortem, PR description, code comment or commit message that Aftershock reads. This includes prompt-injection attempts against the model.
- **Untrusted code**: the customer's repository and its dependencies, plus the model's draft. All of it executes during runs.

## Trust boundaries and controls

1. **Internet → webhooks** (`/api/webhooks/*`)
   - HMAC signatures (or, for sources without a signing scheme, a per-workspace token) are verified in constant time before parsing.
   - Webhook senders share addresses across customers, so valid deliveries are never limited by address: only failed attempts count per address, and valid alerts are limited per workspace. GitHub bodies are capped at 25 MB.
   - A payload size cap and a ±5 minute replay window wherever the source sends a timestamp.
   - Incidents are deduplicated by source fingerprint.
2. **Internet → API, MCP and badge**
   - API tokens are compared by hash. Sessions are HS256 JWTs that name a server-side session row: every request checks the row is not revoked, was used in the last 14 days and is under 30 days old, and that the user is still a member. Sign-out and "Sign out everywhere else" end sessions on the server.
   - Signed-in pages run under a per-request nonce Content Security Policy (`'strict-dynamic'`, no `'unsafe-inline'` scripts); public pages are static and keep a looser policy because they hold no user data.
   - GitHub deliveries are handled once per delivery id.
   - Per-caller rate limits.
   - Tokens carry scopes (`read`, `write`).
   - The badge answers 404 for private or unknown repositories, so it can't be used to find out whether a repository exists.
3. **Tenant ↔ tenant**
   - Every query goes through `scoped(workspaceId)`.
   - Resource ids from the client are always re-checked against the session's workspace.
4. **App → model**
   - Untrusted text is wrapped in random-nonce fences (`lib/model/fence.ts`).
   - Model output is parsed as JSON and validated: one file, inside the allowed path, of the right framework, defining a test, with balanced brackets.
   - A model never decides anything is proven or safe; only test runs do.
   - Custom model endpoints must be public `https://` hosts, and the host is resolved before every call; any private, loopback or link-local answer is refused.
   - Ask Aftershock is capped at 60 questions per workspace per hour.
5. **App → runner (untrusted code)**
   - One fresh microVM (Vercel Sandbox) or container (Docker) per run.
   - The network is allowed only while dependencies install, then set to deny-all before any test runs. A test fails the build if the network is still open after a snapshot is restored.
   - No secrets enter a run. The clone token is read-only, scoped to one repository, and not left in the working tree.
   - Run time and output size are capped. Paths written into the run are checked by `safeTestPath`.
6. **App → GitHub**
   - Writes go only to `aftershock/*` branches, check runs and comments; nothing is ever pushed to a default branch.
   - Clone tokens are minted with the minimum permission.
7. **App → outbound webhooks and Slack**
   - URLs are resolved before connecting, and private, loopback, link-local and metadata addresses are refused (SSRF guard).
   - Bodies are signed with Standard Webhooks (HMAC-SHA256 over id, timestamp and body).
   - Retries use back-off; a target that keeps failing is disabled automatically.
8. **The command line, on a developer's own machine** (`drill`, `close`, `prove`, the local MCP server)
   - Repository code runs only in Docker, with the network off once dependencies are installed. Containers get no variables from the machine, so no keys.
   - Writing out a commit runs nothing from it: hooks and filters are switched off, because one named by a relative path would be taken from the commit itself (`lib/runner/checkout.ts`).
   - Links in a repository can't lead a read or a write outside it. `close` never replaces a file.
   - `close` and `--reviewer` ask before anything is sent to a model.
   - A reviewer given as a command (`--reviewer '<command>'`) is the developer's own program and runs outside Docker, in a folder with the repository's files.
   - *Proven* assumes a test that isn't trying to cheat. A test can write a false report about itself, so read what a model wrote before you commit it.
9. **Coding agents** (local and hosted MCP server)
   - Text from the repository is returned as data with a note that it isn't an instruction, and never in the field that says what to do next.
   - The local server never writes to the working copy, proves only new test files inside the repository, takes its settings from the last commit, and runs one thing at a time.
   - The hosted server takes API tokens only and refuses requests from other websites.
10. **Operators**
   - Kill switch `AFTERSHOCK_RUNS_DISABLED`.
   - Secrets are redacted from structured logs.
   - Migrations run only on production builds and are backward-compatible, so rollback stays safe.

## Threats and mitigations

| Threat | Mitigation | Status |
|---|---|---|
| Forged webhook creates incidents or starts runs (cost) | Signatures or tokens, rate limits, ±5 minute replay window on signed timestamps, 256 KiB cap, dedupe, one 404 for unknown or disabled sources | Shipped (milestone 8) |
| Leaked intake token (token sources) | Header delivery preferred over `?token=`; rotate from Integrations; tokens are encrypted and shown once | Shipped (milestone 8) |
| Prompt injection in issue or alert text steers the model to exfiltrate data | Fencing, no tools for the model, output validation, sandbox without network or secrets | Shipped |
| Ask Aftershock is steered by incident text, or invents incidents | Local retrieval; question and incidents fenced; JSON output; citations must be among the incidents it was given, otherwise no answer is shown | Shipped (milestone 13) |
| Public reliability report leaks details | Aggregate numbers only (no titles, files or code), 24-byte secret link compared in constant time, revocable, `noindex` | Shipped (milestone 13) |
| Draft test reads environment secrets | No secrets in the sandbox; network denied | Shipped |
| Malicious repository code escapes its run | Firecracker microVM isolation; network denied during tests; no shared state between runs | Shipped; shared dependency caches are per-repository and read-only during tests (milestone 4) |
| Install cache poisoning: a pull request's install scripts tamper with a cached environment that later runs reuse | Snapshots are only saved from trusted default-branch commits; pull requests may restore only an identical-lockfile snapshot and never save; keys are per repository; network denied after every restore | Milestone 4 |
| Stolen session cookie used after sign-out | Server-side session rows; sign-out revokes; idle (14 days) and absolute (30 days) expiry; Settings → Sessions to review and revoke | Fixed (hardening, 2026-10-28) |
| Script injection in the app | Nonce-based CSP with `'strict-dynamic'` on every signed-in page | Fixed (hardening, 2026-10-28) |
| Removed member or deleted account keeps a valid session | Membership checked on every page, action and API request | Fixed (audit, 2026-10-28) |
| Cross-tenant data access | `scoped()` everywhere; integration tests for isolation | Shipped |
| Stolen API token | Hash-only storage, revocation, last-used time, read and write scopes (read-only by default in the form) | Shipped |
| SSRF via custom model URL or outbound webhook | Public-https check; connect-time DNS check that refuses private, loopback, link-local and metadata answers; no redirects; Slack targets pinned to hooks.slack.com | Shipped (webhooks in milestone 9) |
| Notification flood or stuck retries | Outbox with claim-once delivery, 5 attempts with back-off, auto-disable after 10 consecutive failures, 30-day retention | Shipped (milestone 9) |
| Badge or showcase leaks private data | Badge only for repositories GitHub reports as public (unknown counts as private), same 404 for private, unknown and disabled; showcase reads only the public sample workspace | Badge shipped (milestone 11); showcase milestone 14 |
| Tampered evidence | Ed25519 signatures over RFC 8785 canonical JSON, with a JWKS endpoint that lists rotated keys; the default key is derived from `AUTH_SECRET` with HKDF | Shipped (milestone 11) |
| Runaway cost from runs | Plan quotas, kill switch, per-source rate limits, metering of every run | Kill switch shipped; metering in milestone 6 |
| Account deletion leaves data behind | Cascading deletes, snapshot removal, 30-day uninstall purge, audit log | Milestone 5 |
| Supply-chain vulnerability in dependencies | `npm audit` in CI, pinned versions, overrides for patched transitive packages | Shipped |

| A commit supplies a program that git runs on the developer's machine | Hooks and filters off when a commit is written out; tests in `tests/unit/runner/untrusted.test.ts` | Fixed before release (0.3.0) |
| Test output forges Aftershock's pull request comment | Output shown only as code that it can't close | Fixed (0.3.0) |
| A test in GitHub Actions reads the API token | Tests started without `AFTERSHOCK_*` variables. Partial: a process of the same user may still read its parent's | Reduced (0.3.0); never use the Action with `pull_request_target` |
| A crafted test report blocks the server | Read in one pass | Fixed (0.3.0) |

## Release security checklist

For every milestone:

- [ ] New endpoints: authentication, `scoped()` tenancy, rate limit, size limits, and input validation with zod or explicit checks.
- [ ] New outbound calls: SSRF guard, timeouts, no secrets in URLs or logs.
- [ ] New stored secrets: encrypted with `lib/crypto.ts`, never returned after creation.
- [ ] New untrusted text reaching a model: fenced, with output validated.
- [ ] New run types: network denied during tests, no secrets, metered, covered by the kill switch.
- [ ] Migrations: additive and backward-compatible.
- [ ] `npm audit` reports 0 vulnerabilities; tests cover the abuse case, not only the happy path.
