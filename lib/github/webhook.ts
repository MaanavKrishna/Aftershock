import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { recordActivity } from "@/lib/notify/outbox";
import { incidentKey, parseIncidentRefs } from "@/lib/domain/ids";
import { github } from "./api";
import { isBot } from "@/lib/billing/plans";
import { fieldsFromIssue } from "@/lib/domain/issueBody";

const clip = (f: { trigger: string; observed: string; expected: string }) => ({ trigger: f.trigger.slice(0, 2000), observed: f.observed.slice(0, 4000), expected: f.expected.slice(0, 2000) });

type Repo = { id: number; name: string; full_name: string; private?: boolean; default_branch?: string };
type Payload = Record<string, any>; // GitHub payloads; only the fields read below are trusted, after the signature check.

async function workspaceByInstallation(installationId: number | undefined) {
  if (!installationId) return null;
  const db = await getDb();
  const [ws] = await db.select().from(s.workspaces).where(eq(s.workspaces.installationId, installationId));
  return ws ?? null;
}

async function repoByFullName(workspaceId: string, fullName: string, includeArchived = false) {
  const db = await getDb();
  const [r] = await db.select().from(s.repositories).where(and(eq(s.repositories.workspaceId, workspaceId), eq(s.repositories.fullName, fullName)));
  return r && (includeArchived || !r.archivedAt) ? r : null;
}

async function logDelivery(workspaceId: string, event: string, detail: string, ok = true) {
  const db = await getDb();
  await db.insert(s.deliveries).values({ workspaceId, kind: "github", event, detail, ok });
}

async function addRepos(workspaceId: string, repos: Repo[]) {
  const db = await getDb();
  for (const r of repos) {
    const known = await repoByFullName(workspaceId, r.full_name, true);
    if (known) {
      // Access came back: the repository is checked again and no longer scheduled for purge.
      if (known.archivedAt || (typeof r.private === "boolean" && known.isPrivate !== r.private)) await db.update(s.repositories).set({ archivedAt: null, ...(typeof r.private === "boolean" ? { isPrivate: r.private } : {}) }).where(eq(s.repositories.id, known.id));
      continue;
    }
    const d = await github.detectFramework(workspaceId, r.full_name);
    // Installation deliveries don't say which branch is the default, so ask.
    const details = await github.repoDetails(workspaceId, r.full_name);
    const { frameworkDef } = await import("@/lib/runner/frameworks");
    await db.insert(s.repositories).values({ workspaceId, githubRepoId: String(r.id), fullName: r.full_name, name: r.name, cloneUrl: `https://github.com/${r.full_name}.git`, framework: d.framework, installCmd: d.install, language: d.language, testDir: d.testDir ?? frameworkDef(d.framework).defaultTestDir, isPrivate: typeof r.private === "boolean" ? r.private : (details?.isPrivate ?? null), ...(details ? { defaultBranch: details.defaultBranch } : {}) });
  }
}

/** Routes one verified GitHub delivery. Returns a short note for the delivery log. */
export async function handleGithubEvent(name: string, p: Payload): Promise<{ note: string }> {
  const db = await getDb();
  const { startTimeTravel, startPrCheck } = await import("@/lib/workflows/start");

  if (name === "installation" && p.action === "created") {
    const account = p.installation.account;
    const [ws] = await db
      .insert(s.workspaces)
      .values({ login: account.login, name: account.login, installationId: p.installation.id, settings: { autoImportIssues: true, autoTravelOnMerge: true, issueLabel: "incident" } })
      .onConflictDoUpdate({ target: s.workspaces.login, set: { installationId: p.installation.id, uninstalledAt: null } })
      .returning();
    if (p.sender?.id) {
      const [user] = await db.select().from(s.users).where(eq(s.users.githubId, String(p.sender.id)));
      if (user) await db.insert(s.memberships).values({ workspaceId: ws.id, userId: user.id, role: "owner" }).onConflictDoNothing();
    }
    await addRepos(ws.id, p.repositories ?? []);
    await logDelivery(ws.id, "installation.created", `${(p.repositories ?? []).length} repositories`);
    return { note: "installed" };
  }

  const ws = await workspaceByInstallation(p.installation?.id);
  if (!ws) return { note: "no workspace for this installation" };

  if (name === "installation" && p.action === "deleted") {
    // Kept for 30 days so a reinstall picks up where it left off; purged by the daily job after that.
    await db.update(s.workspaces).set({ installationId: null, uninstalledAt: new Date() }).where(eq(s.workspaces.id, ws.id));
    await logDelivery(ws.id, "installation.deleted", "GitHub App removed");
    return { note: "uninstalled" };
  }

  if (name === "installation_repositories") {
    await addRepos(ws.id, p.repositories_added ?? []);
    const { archiveRepositories } = await import("@/lib/data/lifecycle");
    await archiveRepositories(ws.id, (p.repositories_removed ?? []).map((r: Repo) => r.full_name));
    await logDelivery(ws.id, `installation_repositories.${p.action}`, `${(p.repositories_added ?? []).length} added, ${(p.repositories_removed ?? []).length} removed`);
    return { note: "repositories updated" };
  }

  const repo = p.repository?.full_name ? await repoByFullName(ws.id, p.repository.full_name) : null;
  if (!repo) return { note: "repository not tracked" };
  // Every delivery names the current default branch: follow it when it was renamed or switched.
  const branch = p.repository.default_branch;
  if (typeof branch === "string" && branch && branch !== repo.defaultBranch) {
    await db.update(s.repositories).set({ defaultBranch: branch }).where(eq(s.repositories.id, repo.id));
    repo.defaultBranch = branch;
  }

  if (name === "issues" && p.action === "closed") {
    const label = (ws.settings.issueLabel ?? "incident").toLowerCase();
    const labelled = (p.issue.labels ?? []).some((l: { name: string }) => l.name.toLowerCase() === label);
    if (!labelled || ws.settings.autoImportIssues === false) return { note: "issue not labelled" };
    const ref = `${repo.name}#${p.issue.number}`;
    const [dupe] = await db.select().from(s.incidents).where(and(eq(s.incidents.workspaceId, ws.id), eq(s.incidents.sourceRef, ref)));
    if (dupe) return { note: "already imported" };
    const fix = await github.closingCommit(ws.id, repo.fullName, p.issue.number);
    const { insertIncident } = await import("@/lib/incidents/create");
    const inc = await insertIncident(ws.id, {
      repoId: repo.id, title: String(p.issue.title).slice(0, 200), ...clip(fieldsFromIssue(String(p.issue.body ?? ""))),
      source: "issue", sourceRef: ref, fixSha: fix.sha ?? null, fixPr: fix.pr ?? null, status: "awaiting_fix",
      statusReason: fix.sha || fix.pr ? null : "The issue was closed without a linked fix. Link the fix commit or PR to start time travel.",
    });
    await recordActivity({ workspaceId: ws.id, incidentId: inc.id, title: `Imported from issue #${p.issue.number}`, detail: `${incidentKey(ws.incidentPrefix, inc.number)} · ${repo.name}`, tone: "pass", event: "incident.opened" });
    await logDelivery(ws.id, "issues.closed", `#${p.issue.number} labelled ${label}`);
    if (fix.sha || fix.pr) await startTimeTravel(inc.id);
    return { note: "incident imported" };
  }

  if (name === "pull_request") {
    const pr = p.pull_request;
    if (String(pr.head?.ref ?? "").startsWith("aftershock/")) {
      if (p.action === "closed") {
        await db.update(s.memoryTests).set({ botPrState: pr.merged ? "merged" : "closed" }).where(and(eq(s.memoryTests.workspaceId, ws.id), eq(s.memoryTests.botPr, pr.number)));
      }
      return { note: "own branch" };
    }
    if (p.action === "closed" && pr.merged) {
      const refs = parseIncidentRefs(`${pr.title}\n${pr.body ?? ""}`, ws.incidentPrefix);
      if (refs.length && ws.settings.autoTravelOnMerge !== false) {
        const waiting = await db.select().from(s.incidents).where(and(eq(s.incidents.workspaceId, ws.id), inArray(s.incidents.number, refs), inArray(s.incidents.status, ["awaiting_fix", "unproven"])));
        for (const inc of waiting) {
          await db.update(s.incidents).set({ repoId: inc.repoId ?? repo.id, fixSha: pr.merge_commit_sha, fixPr: pr.number, fixTitle: String(pr.title).slice(0, 200), parentSha: null, updatedAt: new Date() }).where(eq(s.incidents.id, inc.id));
          await recordActivity({ workspaceId: ws.id, incidentId: inc.id, title: "Fix merged", detail: `PR #${pr.number} · ${String(pr.title).slice(0, 120)}`, tone: "pass" });
          await startTimeTravel(inc.id);
        }
      }
      // Alerts that nobody linked: a merged PR changing the files they point at is offered as their fix.
      const { suggestFixes } = await import("@/lib/incidents/suggestFix");
      const suggested = await suggestFixes(ws, repo, { number: pr.number, sha: String(pr.merge_commit_sha ?? ""), title: String(pr.title ?? "") }, refs);
      await logDelivery(ws.id, "pull_request.closed", `#${pr.number} merged${refs.length ? ` · fixes ${refs.map((n) => incidentKey(ws.incidentPrefix, n)).join(", ")}` : ""}`);
      return { note: "merged" };
    }
    if (["opened", "synchronize", "reopened", "ready_for_review"].includes(p.action)) {
      const { files, diff, count, truncated } = await github.prFiles(ws.id, repo.fullName, pr.number);
      const checkRunId = await github.createCheckRun(ws.id, repo.fullName, pr.head.sha);
      const [prev] = await db.select().from(s.prChecks).where(and(eq(s.prChecks.repoId, repo.id), eq(s.prChecks.prNumber, pr.number))).limit(1);
      const [check] = await db
        .insert(s.prChecks)
        .values({ workspaceId: ws.id, repoId: repo.id, prNumber: pr.number, title: String(pr.title).slice(0, 200), headSha: pr.head.sha, baseSha: pr.base.sha, filesChanged: count ?? files.length, changedFiles: files, filesTruncated: Boolean(truncated), diff, status: "queued", checkRunId, commentId: prev?.commentId ?? null, author: pr.user?.login ?? null, authorIsBot: pr.user ? isBot(pr.user) : false })
        .returning();
      await db.update(s.repositories).set({ lastCheckAt: new Date() }).where(eq(s.repositories.id, repo.id));
      await logDelivery(ws.id, `pull_request.${p.action}`, `#${pr.number} · signature ok`);
      await startPrCheck(check.id);
      return { note: "check started" };
    }
  }

  if (name === "repository" && (p.action === "privatized" || p.action === "publicized")) {
    await db.update(s.repositories).set({ isPrivate: p.action === "privatized" }).where(eq(s.repositories.id, repo.id));
    return { note: `repository ${p.action}` };
  }

  // Merge queue: GitHub asks for checks on a temporary commit that is the queued PR merged onto the queue's base.
  if (name === "merge_group") {
    if (p.action !== "checks_requested") return { note: "ignored" };
    const { flagEnabled } = await import("@/lib/flags");
    if (!flagEnabled("mergeQueue", ws.settings)) return { note: "merge queue off" };
    const g = p.merge_group;
    const headSha = String(g.head_sha ?? "");
    const ref = String(g.head_ref ?? "");
    if (!/^[0-9a-f]{40}$/.test(headSha)) return { note: "ignored" };
    const prNumber = Number(ref.match(/\/pr-(\d+)-[0-9a-f]+$/)?.[1] ?? 0);
    const { files, diff, count, truncated } = await github.compareFiles(ws.id, repo.fullName, String(g.base_sha), headSha);
    const checkRunId = await github.createCheckRun(ws.id, repo.fullName, headSha);
    const title = String(g.head_commit?.message ?? `Merge queue · PR #${prNumber}`).split("\n")[0].slice(0, 200);
    const [check] = await db
      .insert(s.prChecks)
      .values({ workspaceId: ws.id, repoId: repo.id, prNumber, title, headSha, baseSha: String(g.base_sha), testedSha: headSha, mergeGroupRef: ref.slice(0, 300), filesChanged: count ?? files.length, changedFiles: files, filesTruncated: Boolean(truncated), diff, status: "queued", checkRunId })
      .returning();
    await logDelivery(ws.id, "merge_group.checks_requested", `PR #${prNumber} · ${headSha.slice(0, 7)}`);
    await startPrCheck(check.id);
    return { note: "check started" };
  }

  if (name === "check_run" && p.action === "rerequested") {
    const [check] = await db.select().from(s.prChecks).where(and(eq(s.prChecks.workspaceId, ws.id), eq(s.prChecks.checkRunId, p.check_run.id)));
    if (check) {
      await db.update(s.prChecks).set({ status: "queued", verdict: null }).where(eq(s.prChecks.id, check.id));
      await logDelivery(ws.id, "check_run.rerequested", `#${check.prNumber}`);
      await startPrCheck(check.id);
    }
    return { note: "re-run" };
  }

  return { note: "ignored" };
}
