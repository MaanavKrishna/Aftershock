export class NotReproducible extends Error {}

/** The host did not answer the question (rate limit, permissions, outage). Never the same as "it isn't there". */
export class HistoryUnavailable extends Error {
  name = "HistoryUnavailable";
  constructor(readonly status: number, what: string) {
    super(status === 403 || status === 429 ? `GitHub refused to read ${what} (${status}): rate limited, or the app lost access. Try again later.` : `GitHub could not read ${what} (${status}). Try again later.`);
  }
}

export const REF = /^[A-Za-z0-9][A-Za-z0-9._/~^-]{0,99}$/;

export type Resolved = { fixSha: string; parentSha: string; title: string; changedFiles: string[]; diff: string };

export type History = { commits: { sha: string; subject: string }[]; reachedRoot: boolean };

/** Read access to a repository's history, from local git or the GitHub API. */
export interface GitSource {
  revParse(ref: string): Promise<string | null>;
  /** The fix commit, its first parent, and what it changed. Throws NotReproducible for root or unknown commits. */
  resolveFix(fixRef: string): Promise<Resolved>;
  readFileAt(sha: string, file: string, max?: number): Promise<string | null>;
  listFiles(sha: string): Promise<string[]>;
  /** First-parent ancestors, newest first, starting at sha (inclusive). reachedRoot is true only when the last one has no parent. */
  firstParentChain(sha: string, max: number): Promise<History>;
}
