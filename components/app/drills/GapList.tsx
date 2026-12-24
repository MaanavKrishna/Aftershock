import { Card } from "@/components/ui/Card";
import { Verdict } from "@/components/ui/Verdict";
import type { DrillDetail } from "@/lib/db/queries/scope";
import { closeCommand, type Arranged } from "@/lib/domain/drill";
import { Command } from "./Command";
import { DismissForm } from "./DismissForm";
import { FixMeta } from "./FixMeta";

export type Row = Arranged<DrillDetail["results"][number]>;

function note(r: Row): string {
  if (r.state === "closed") return r.testPath ? `A test was proven for this in ${r.testPath}, but this later drill ran without it. Is it committed?` : "Something noticed this once, but not in this later drill.";
  const why = r.outcome === "through" ? "A test proves this was a real bug. It came back, and nothing failed." : "Nothing failed when this fix was undone. It may be a gap, or may never have been a bug.";
  return r.stateReason ? `${why} ${r.stateReason[0].toUpperCase()}${r.stateReason.slice(1)}.` : why;
}

/** What nothing noticed, numbered as in the picture, with the two things to do about each: write a test, or say why not. */
export function GapList({ gaps, repo, dir }: { gaps: Row[]; repo: string; dir: string }) {
  const leads = gaps.some((r) => r.outcome === "lead");
  return (
    <section aria-labelledby="gaps-h" className="flex flex-col gap-3">
      <div className="flex max-w-3xl flex-col gap-1">
        <h2 id="gaps-h" className="m-0 text-title-3 font-semibold text-fg">
          Nothing noticed these
        </h2>
        <p className="m-0 text-callout text-fg-2">
          The command writes a test for one of them and keeps it only if it is proven. Add <code className="font-mono">--upload</code> to record the result here.
          {leads && " Expect to dismiss many: in our own trial on public projects, a model judged 39 of 57 leads not worth a test."}
        </p>
      </div>
      <Card>
        <ol className="m-0 list-none p-0">
          {gaps.map((r) => (
            <li key={r.id} id={`gap-${r.fixSha}`} className="flex scroll-mt-20 gap-3 border-b border-border-soft px-4 py-4 transition-colors duration-200 last:border-b-0 target:bg-signal-soft sm:gap-4 sm:px-5">
              <span className="w-5 shrink-0 pt-px text-right text-ui font-semibold tabular-nums text-fg-3">{r.number}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
                    <h3 tabIndex={-1} className="m-0 min-w-0 flex-[1_1_16rem] break-words text-ui font-medium text-fg">{r.title}</h3>
                    {r.outcome === "through" ? <Verdict kind="recur" label="Proven bug" size="sm" /> : <Verdict kind="inconclusive" label="Lead" size="sm" />}
                  </div>
                  <FixMeta r={r} repo={repo} />
                </div>
                <p className="m-0 break-words text-callout text-fg-2">{note(r)}</p>
                <div className="flex flex-wrap items-start gap-2">
                  <Command text={closeCommand(r.fixSha, dir)} label="Copy" />
                  <DismissForm resultId={r.id} title={r.title} />
                </div>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </section>
  );
}
