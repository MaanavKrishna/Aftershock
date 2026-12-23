import { day } from "@/lib/format";
import type { DrillResultRow } from "@/lib/db/schema";
import { Breakable } from "./Breakable";

const link = "inline-flex min-h-6 min-w-6 items-center font-mono text-fg-2 underline decoration-border-strong underline-offset-2 hover:text-fg";

/** Which commit fixed it, when, and which files it changed. */
export function FixMeta({ r, repo, files = true }: { r: DrillResultRow; repo: string; files?: boolean }) {
  return (
    <span className="text-caption text-fg-3">
      <a href={`https://github.com/${repo}/commit/${r.fixSha}`} rel="noopener" className={link}>
        {r.fixSha.slice(0, 7)}
      </a>
      {r.pr && (
        <>
          {" · "}
          <a href={`https://github.com/${repo}/pull/${r.pr}`} rel="noopener" className={link}>
            #{r.pr}
          </a>
        </>
      )}
      {" · "}fixed {day(r.fixedOn)}
      {files && r.files.length > 0 && (
        <>
          {" · "}
          <Breakable text={r.files[0]} />
          {r.files.length > 1 && ` and ${r.files.length - 1} more`}
        </>
      )}
    </span>
  );
}
