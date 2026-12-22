import type { Judged, Rate } from "@/lib/domain/catch";
import type { Candidate } from "@/lib/history/find";

export type DrillResult = Judged & { fix: Pick<Candidate, "sha" | "date" | "title" | "pr" | "sources"> };

export type DrillReport = {
  schema: 1;
  repository: string;
  head: string;
  framework: string;
  startedAt: string;
  minutes: number;
  searched: { commits: number; /** Commits that look like bug fixes. */ fixes: number; /** Looked at, but rewritten since, so they can't be brought back. */ movedOn: number; shallow: boolean };
  suite: { tests: number; steady: number; seconds: number; types: string | null };
  /** Set when the drill can't be trusted; there are no results then. */
  invalid?: string;
  results: DrillResult[];
  rate: Rate;
};
