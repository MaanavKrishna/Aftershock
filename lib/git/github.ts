import { HistoryUnavailable, NotReproducible, REF, type GitSource, type History, type Resolved } from "./types";

/** GitHub's answers for "there is no such thing here": not found, not a valid object, empty repository. */
const ABSENT = new Set([404, 409, 422]);

type Commit = { sha: string; parents: { sha: string }[]; commit: { message: string }; files?: { filename: string; previous_filename?: string; patch?: string }[] };

/** Repository history through the GitHub REST API — used on servers without a git binary. */
export class GithubSource implements GitSource {
  constructor(
    private fullName: string,
    private token?: string,
    private fetcher: typeof fetch = fetch,
  ) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) throw new Error("Invalid repository name");
  }

  private async get(path: string, accept = "application/vnd.github+json"): Promise<Response> {
    return this.fetcher(`https://api.github.com/repos/${this.fullName}${path}`, {
      headers: { Accept: accept, "X-GitHub-Api-Version": "2022-11-28", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
    });
  }

  /** The response, or null when GitHub says it doesn't exist. Any other failure throws: it must never read as "missing". */
  private async find(path: string, what: string, accept?: string): Promise<Response | null> {
    const res = await this.get(path, accept);
    if (res.ok) return res;
    if (ABSENT.has(res.status)) return null;
    throw new HistoryUnavailable(res.status, what);
  }

  private async commit(ref: string): Promise<Commit | null> {
    if (!REF.test(ref)) return null;
    const res = await this.find(`/commits/${encodeURIComponent(ref)}`, `commit ${ref}`);
    return res ? ((await res.json()) as Commit) : null;
  }

  async revParse(ref: string) {
    return (await this.commit(ref))?.sha ?? null;
  }

  async resolveFix(fixRef: string): Promise<Resolved> {
    const c = await this.commit(fixRef);
    if (!c) throw new NotReproducible(`The fix commit ${fixRef} does not exist in this repository.`);
    if (!c.parents.length) throw new NotReproducible("The fix is the repository’s first commit, so there is no “before the fix” to travel back to.");
    const files = c.files ?? [];
    return {
      fixSha: c.sha,
      parentSha: c.parents[0].sha,
      title: c.commit.message.split("\n")[0],
      changedFiles: files.map((f) => f.filename),
      diff: files.filter((f) => f.patch).map((f) => `--- a/${f.filename}\n+++ b/${f.filename}\n${f.patch}`).join("\n").slice(0, 400_000),
    };
  }

  async readFileAt(sha: string, file: string, max = 12_000) {
    if (!REF.test(sha)) return null;
    const res = await this.find(`/contents/${file.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(sha)}`, file, "application/vnd.github.raw");
    return res ? (await res.text()).slice(0, max) : null;
  }

  async listFiles(sha: string) {
    if (!REF.test(sha)) return [];
    const res = await this.find(`/git/trees/${encodeURIComponent(sha)}?recursive=1`, "the file list");
    if (!res) return [];
    const data = (await res.json()) as { tree: { path: string; type: string }[] };
    return data.tree.filter((t) => t.type === "blob").map((t) => t.path);
  }

  async firstParentChain(sha: string, max: number): Promise<History> {
    const commits: History["commits"] = [];
    if (!REF.test(sha)) return { commits, reachedRoot: false };
    let next: string | undefined = sha;
    // Each page lists commits by date with side branches mixed in, so a parent can fall outside it: ask again from there.
    for (let page = 0; next && commits.length < max && page < 10; page++) {
      const res = await this.find(`/commits?sha=${encodeURIComponent(next)}&per_page=100`, "the commit history");
      if (!res) break;
      const list = (await res.json()) as Commit[];
      const bySha = new Map(list.map((c) => [c.sha, c]));
      let cur: Commit | undefined = bySha.get(next) ?? (page === 0 ? list[0] : undefined);
      if (!cur) break;
      while (cur && commits.length < max) {
        commits.push({ sha: cur.sha, subject: cur.commit.message.split("\n")[0] });
        next = cur.parents[0]?.sha;
        cur = next ? bySha.get(next) : undefined;
      }
    }
    return { commits, reachedRoot: commits.length > 0 && !next };
  }
}
