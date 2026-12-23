import type { Judged, Rate } from "@/lib/domain/catch";
import type { ReviewerReport } from "@/lib/reviewers/lane";
import type { Introduced } from "./introduced";
import type { Candidate } from "@/lib/history/find";

export type DrillResult = Judged & { /** The change that introduced it, when tracing was asked for and could be proven. */ introduced?: Introduced; /** A test proven for it since, kept by the local MCP server. */ closed?: string; fix: Pick<Candidate, "sha" | "date" | "title" | "pr" | "sources"> };

export type DrillReport = {
  schema: 1;
  repository: string;
  /** The folder of a monorepo that was drilled, when it wasn't the whole repository. */
  dir?: string;
  head: string;
  framework: string;
  startedAt: string;
  minutes: number;
  searched: { commits: number; /** Commits that look like bug fixes. */ fixes: number; /** Looked at, but rewritten since, so they can't be brought back. */ movedOn: number; shallow: boolean };
  suite: { tests: number; steady: number; seconds: number; types: string | null; /** The setup builds the code once. Undoing a fix doesn't rebuild it. */ built?: true };
  /** Set when the drill can't be trusted; there are no results then. */
  invalid?: string;
  results: DrillResult[];
  /** Set when time ran out before every picked fix was tried. */
  stoppedEarly?: { planned: number };
  rate: Rate;
  /** Present when an AI reviewer was tested too. Never combined with the results above. */
  reviewer?: ReviewerReport;
};
