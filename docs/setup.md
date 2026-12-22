# Setup

This guide deploys Aftershock to Vercel with Neon. To run everything on one machine instead, see [Self-hosting with Docker Compose](self-hosting.md).

## Local development

```bash
npm install
cp .env.example .env.local
npm run dev
```

- **Database**: with no `DATABASE_URL`, Aftershock uses embedded Postgres (PGlite) in `./data/pglite`. Migrations run automatically.
- **Runner**: time travel and pull request checks run in Docker. Run folders live in `~/.cache/aftershock/runs` (override with `AFTERSHOCK_WORK_DIR`) because Docker Desktop and Colima share the home folder with containers.
- **Workflows**: in development they run in-process. On Vercel they run durably with the Workflow SDK.
- **Demo (local only)**: `AFTERSHOCK_DEMO=1` shows “Try the demo workspace” on the sign-in page. Vercel builds without it delete any demo workspace from the database (`scripts/remove-demo-data.mts`).

## 1. GitHub App (sign-in and repositories)

One GitHub App handles both “Sign in with GitHub” and repository access.

1. Deploy first (step 3) so the app has a public URL, and set `APP_URL` to it.
2. On GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App** (or the organisation's settings) and fill in:

| Setting | Value |
|---|---|
| Homepage URL | `APP_URL` |
| Callback URL (sign-in) | `APP_URL/api/auth/callback` |
| Setup URL | `APP_URL/onboarding` |
| Webhook URL | `APP_URL/api/webhooks/github`, with a long random **Webhook secret** |
| Repository permissions | Contents **read & write**, Issues **read**, Metadata **read**, Checks **read & write**, Pull requests **read & write** |
| Events | Issues, Pull request, Check run, Merge group, Repository (installation events are always sent) |

3. After creating it, generate a **private key** and a **client secret**, then add these to Vercel (Production) and redeploy:

| Variable | From |
|---|---|
| `GITHUB_APP_ID` | App ID |
| `GITHUB_APP_SLUG` | the app's URL name (`github.com/apps/<slug>`) |
| `GITHUB_APP_PRIVATE_KEY` | the downloaded `.pem` file (newlines may be written as `\n`) |
| `GITHUB_WEBHOOK_SECRET` | the webhook secret you chose |
| `AUTH_GITHUB_ID` | Client ID |
| `AUTH_GITHUB_SECRET` | the client secret |

4. Install the app on your repositories from `https://github.com/apps/<slug>/installations/new`. Each installation becomes a workspace; on sign-in, people who can access an installation join it (the first as owner, later ones as members).

Changing the production domain later: update `APP_URL` in Vercel, redeploy, and change the Homepage, Callback, Setup and Webhook URLs in the GitHub App's settings to the new domain.

Contents write is used only to open test PRs on `aftershock/*` branches. Runners always clone with a one-hour token scoped **read-only** to a single repository. Make the app public in its GitHub settings (**Advanced → Make public**) so other accounts and organisations can install it.

## 2. Database (Neon)

Create a Neon Postgres database from the Vercel project's **Storage** tab; it sets `DATABASE_URL`. Migrations run automatically on every Vercel build (`npm run vercel-build`). To run them by hand: `npm run db:migrate`.

After changing `lib/db/schema.ts`, generate a migration with `npm run db:generate`.

## 3. Deploy to Vercel

1. Import the repository in Vercel and add every variable from `.env.example` that applies.
2. Set `APP_URL` to the production URL, `ENCRYPTION_KEY` and `AUTH_SECRET` to long random strings, and `CRON_SECRET`.
3. On Vercel, runs use **Vercel Sandbox** (one Firecracker microVM per run) and workflows use the **Workflow SDK** automatically. `vercel.json` schedules the nightly re-check at 03:00 UTC.
4. Recommended: add a Vercel Firewall rate-limit rule on `/api/webhooks/*` and `/api/v1/*`. Aftershock also limits per instance (300 webhook and 120 API requests per minute per caller).

## 4. Model

Under **Integrations → Model provider**:

- **Claude** (default): uses `ANTHROPIC_API_KEY` from the server, or a key you save for the workspace. Haiku 5.5 does everyday work (first drafts, triage, questions, postmortems). Sonnet 5.6 takes over when a first draft fails and for suggested fixes. If Sonnet declines a request, Anthropic may answer it with another Claude model.
- **Server model from before v0.3**: a server that sets `MODEL_API_KEY` (with `MODEL_BASE_URL`, `MODEL_NAME`) and no `ANTHROPIC_API_KEY` keeps working.
- **Vercel AI Gateway**: a model id such as `provider/model` and a gateway key (or `AI_GATEWAY_API_KEY`).
- **Custom**: any OpenAI-compatible `https://` endpoint. Private, loopback and internal addresses are refused.

Changing the provider, or a custom address, removes the saved key, so it is never sent to a different service.

Keys are encrypted at rest (AES-256-GCM) and never sent to a runner.

## 5. Alerts and tickets

Under **Integrations**, connect Sentry or PagerDuty (and, from **Settings → Labs**, incident.io, Linear, Rootly, Opsgenie, Datadog, Jira or a generic signed webhook):

1. Save the provider's signing secret, or generate a secret or token for sources where Aftershock creates it.
2. Paste the webhook URL shown there (`APP_URL/api/webhooks/<source>?workspace=<login>`).
3. Map projects or services to repositories, e.g. `shop-backend:ecommerce-api`.
4. **Send test delivery** to check authentication end to end.

Alerts open incidents in *Awaiting fix*. When a PR that mentions the incident (for example “Fixes INC-16”) merges, time travel starts. Per-source details: [Integrations](integrations.md).

## Importing past incidents

**New incident → GitHub issue** lists closed issues labelled `incident` (20 per repository). **Import all and time travel** brings up to 25 in at once. Issues closed by a fix start time travel in the background, three at a time, so you get a memory of past incidents on day one.

## Merge queue

If the repository uses a [GitHub merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue):

1. In the GitHub App settings → **Permissions & events**, tick the **Merge group** event and save. Installations are asked to accept the change.
2. Turn on **Merge queue checks** in **Settings → Labs**.
3. In the branch ruleset, make the **Aftershock** check required. The queue then waits for it.

Each queue entry runs the relevant memory tests on the queue's commit (the pull request merged onto everything ahead of it). The verdict is posted on the check run only, with no comment.

## Roles

| | Owner | Admin | Member |
|---|:-:|:-:|:-:|
| Record incidents, start time travel, add notes | ✓ | ✓ | ✓ |
| Override a failing check | ✓ | ✓ | |
| Repository runner and check mode | ✓ | ✓ | |
| Integrations, API tokens, workspace settings | ✓ | ✓ | |
| See and end their own sessions (Settings → Sessions) | ✓ | ✓ | ✓ |
