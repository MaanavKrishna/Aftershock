import { octokitFor } from "./app";

export type Detected = { framework: import("@/lib/runner/frameworks").Framework; install: string; language: string; testDir?: string };

/** Changed files as paths (a rename counts under both names). `truncated`: GitHub stopped listing at its limit. */
export type ChangedFiles = { files: string[]; diff: string; count?: number; truncated?: boolean };
export type RepoDetails = { isPrivate: boolean; defaultBranch: string };

export type GithubApi = {
  detectFramework(workspaceId: string, fullName: string): Promise<Detected>;
  closingCommit(workspaceId: string, fullName: string, issue: number): Promise<{ sha?: string; pr?: number }>;
  prFiles(workspaceId: string, fullName: string, pr: number): Promise<ChangedFiles>;
  /** Files changed between two commits (merge queue: base → merge group head). */
  compareFiles(workspaceId: string, fullName: string, base: string, head: string): Promise<ChangedFiles>;
  createCheckRun(workspaceId: string, fullName: string, headSha: string): Promise<number | null>;
  completeCheckRun(workspaceId: string, fullName: string, id: number | null, conclusion: "success" | "failure" | "neutral", summary: string, url: string): Promise<void>;
  upsertComment(workspaceId: string, fullName: string, pr: number, body: string, existing: number | null): Promise<number | null>;
  /** Visibility and default branch, or null when the repository can't be read. */
  repoDetails(workspaceId: string, fullName: string): Promise<RepoDetails | null>;
  /** Open PR numbers, or null when GitHub is not connected (callers fall back to recent checks). */
  openPullRequests(workspaceId: string, fullName: string): Promise<number[] | null>;
};

type Closer = { __typename: "PullRequest"; number: number; mergeCommit: { oid: string } | null } | { __typename: "Commit"; oid: string } | null;

/** The fix an issue's closer points at: a merged pull request (and its merge commit) or a commit. */
export function fixFromCloser(closer: Closer): { sha?: string; pr?: number } {
  if (closer?.__typename === "PullRequest") return closer.mergeCommit ? { sha: closer.mergeCommit.oid, pr: closer.number } : { pr: closer.number };
  if (closer?.__typename === "Commit") return { sha: closer.oid };
  return {};
}

const split = (fullName: string) => {
  const [owner, repo] = fullName.split("/");
  return { owner, repo };
};

type RawFile = { filename: string; previous_filename?: string; patch?: string };
export function changedFiles(raw: RawFile[], truncated: boolean): ChangedFiles {
  return {
    files: [...new Set(raw.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename])))],
    diff: raw.map((f) => `--- ${f.filename}\n${f.patch ?? ""}`).join("\n").slice(0, 60_000),
    count: raw.length,
    truncated,
  };
}

/** GitHub lists at most 3,000 files for a pull request and 300 for a comparison. */
export const PR_FILES_CAP = 3000;
export const COMPARE_FILES_CAP = 300;

/** Every page of a pull request's files, up to GitHub's own limit. */
export async function allPrFiles(page: (n: number) => Promise<RawFile[]>): Promise<ChangedFiles> {
  const raw: RawFile[] = [];
  for (let n = 1; n <= PR_FILES_CAP / 100; n++) {
    const batch = await page(n);
    raw.push(...batch);
    if (batch.length < 100) break;
  }
  return changedFiles(raw, raw.length >= PR_FILES_CAP);
}

const real: GithubApi = {
  async detectFramework(workspaceId, fullName) {
    const ok = await octokitFor(workspaceId);
    const read = async (path: string) => {
      if (!ok) return null;
      try {
        const { data } = await ok.request("GET /repos/{owner}/{repo}/contents/{path}", { ...split(fullName), path });
        return "content" in data ? Buffer.from(data.content, "base64").toString("utf8") : null;
      } catch {
        return null;
      }
    };
    const { detectFramework } = await import("@/lib/runner/frameworks");
    return detectFramework(read);
  },
  async closingCommit(workspaceId, fullName, issue) {
    const ok = await octokitFor(workspaceId);
    if (!ok) return {};
    // REST "closed" events carry no commit when a pull request closed the issue; GraphQL names the closer.
    const { owner, repo } = split(fullName);
    const data = await ok.graphql<{ repository: { issue: { timelineItems: { nodes: { closer: Closer }[] } } | null } }>(
      `query($owner: String!, $repo: String!, $issue: Int!) {
        repository(owner: $owner, name: $repo) { issue(number: $issue) { timelineItems(itemTypes: [CLOSED_EVENT], last: 1) { nodes { ... on ClosedEvent {
          closer { __typename ... on PullRequest { number mergeCommit { oid } } ... on Commit { oid } }
        } } } } }
      }`,
      { owner, repo, issue },
    );
    return fixFromCloser(data.repository.issue?.timelineItems.nodes[0]?.closer ?? null);
  },
  async prFiles(workspaceId, fullName, pr) {
    const ok = await octokitFor(workspaceId);
    if (!ok) return { files: [], diff: "" };
    return allPrFiles(async (page) => (await ok.request("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", { ...split(fullName), pull_number: pr, per_page: 100, page })).data);
  },
  async compareFiles(workspaceId, fullName, base, head) {
    const ok = await octokitFor(workspaceId);
    if (!ok) return { files: [], diff: "" };
    const { data } = await ok.request("GET /repos/{owner}/{repo}/compare/{basehead}", { ...split(fullName), basehead: `${base}...${head}`, per_page: 100 });
    const files = data.files ?? [];
    return changedFiles(files, files.length >= COMPARE_FILES_CAP);
  },
  async repoDetails(workspaceId, fullName) {
    const ok = await octokitFor(workspaceId);
    if (!ok) return null;
    try {
      const { data } = await ok.request("GET /repos/{owner}/{repo}", split(fullName));
      return { isPrivate: Boolean(data.private), defaultBranch: data.default_branch };
    } catch {
      return null;
    }
  },
  async createCheckRun(workspaceId, fullName, headSha) {
    const ok = await octokitFor(workspaceId);
    if (!ok) return null;
    const { data } = await ok.request("POST /repos/{owner}/{repo}/check-runs", { ...split(fullName), name: "Aftershock", head_sha: headSha, status: "in_progress" });
    return Number(data.id);
  },
  async completeCheckRun(workspaceId, fullName, id, conclusion, summary, url) {
    const ok = await octokitFor(workspaceId);
    if (!ok || !id) return;
    await ok.request("PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}", { ...split(fullName), check_run_id: id, status: "completed", conclusion, details_url: url, output: { title: summary.split("\n").find((l) => l.startsWith("###"))?.replace(/^#+\s*/, "") ?? "Aftershock", summary } });
  },
  async upsertComment(workspaceId, fullName, pr, body, existing) {
    const ok = await octokitFor(workspaceId);
    if (!ok) return null;
    if (existing) {
      await ok.request("PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}", { ...split(fullName), comment_id: existing, body });
      return existing;
    }
    const { data } = await ok.request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...split(fullName), issue_number: pr, body });
    return Number(data.id);
  },
  async openPullRequests(workspaceId, fullName) {
    const ok = await octokitFor(workspaceId);
    if (!ok) return null;
    const { data } = await ok.request("GET /repos/{owner}/{repo}/pulls", { ...split(fullName), state: "open", per_page: 100 });
    return data.map((p) => p.number);
  },
};

const noop: GithubApi = {
  detectFramework: async () => ({ framework: "pytest", install: "pip install -r requirements.txt", language: "Python" }),
  closingCommit: async () => ({}),
  prFiles: async () => ({ files: [], diff: "" }),
  compareFiles: async () => ({ files: [], diff: "" }),
  repoDetails: async () => null,
  createCheckRun: async () => null,
  completeCheckRun: async () => undefined,
  upsertComment: async () => null,
  openPullRequests: async () => null,
};

let override: Partial<GithubApi> | null = null;
/** Tests replace GitHub with fakes; anything not overridden becomes a no-op. */
export function setGithubApi(o: Partial<GithubApi> | null) {
  override = o;
}

export const github: GithubApi = new Proxy({} as GithubApi, {
  get: (_t, key: keyof GithubApi) => (override ? override[key] ?? noop[key] : real[key]),
});

export const closingCommit = (w: string, f: string, n: number) => github.closingCommit(w, f, n);
