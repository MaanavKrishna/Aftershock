import type { ReactNode } from "react";
import { KeyValue } from "@/components/app/bits";
import { Card, CardHead } from "@/components/ui/Card";
import type { DrillDetail } from "@/lib/db/queries/scope";
import { arrange, summaryOf } from "@/lib/domain/drill";
import { duration } from "@/lib/format";
import { DrillTable } from "./DrillTable";
import { GapFocus } from "./GapFocus";
import { GapList } from "./GapList";
import { TremorChart } from "./TremorChart";

/** What makes these numbers less certain, in the drill's own terms. */
function cautions({ facts: f }: DrillDetail["drill"], tried: number): string[] {
  const off = f.tests - f.steady;
  return [
    ...(f.planned && f.planned > tried ? [`Time ran out after ${tried} of ${f.planned} fixes.`] : []),
    ...(off > f.tests * 0.1 ? [`${off} of ${f.tests} tests didn’t pass even on healthy code, so they couldn’t notice anything. Some gaps may not be real.`] : []),
    ...(f.built ? ["The setup builds the code once, and undoing a fix doesn’t rebuild it. Tests that load the built copy couldn’t notice anything."] : []),
    ...(f.shallow ? ["This was a shallow clone, so older fixes weren’t searched."] : []),
  ];
}

/** One drill: the picture, the gaps, then every result as a table. `aside` is what stands beside them. */
export function DrillView({ data, aside }: { data: DrillDetail; aside?: ReactNode }) {
  const { drill, repo } = data;
  const rows = arrange(data.results, drill.startedAt);
  const gaps = rows.filter((r) => r.group === "gap");
  const notes = cautions(drill, rows.length);
  const f = drill.facts;
  return (
    <div className="flex flex-col gap-8">
      <GapFocus drill={drill.id} gaps={gaps.map((g) => ({ sha: g.fixSha, title: g.title }))} />
      {rows.length > 0 && (
        <Card>
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1.5 border-b border-border-soft px-3 py-3.5 sm:px-5">
            <p className="m-0 min-w-0 flex-[1_1_20rem] text-callout text-fg-2">{summaryOf(rows)}</p>
            <a href="#all" className="inline-flex min-h-6 items-center text-callout font-medium text-signal underline underline-offset-2">
              Read it as a table
            </a>
          </div>
          <TremorChart items={rows} types={f.types} />
        </Card>
      )}
      <div className="grid items-start gap-8 xl:grid-cols-3 xl:gap-6">
        <div className="flex min-w-0 flex-col gap-8 xl:col-span-2">
          {gaps.length > 0 && <GapList gaps={gaps} repo={repo.fullName} dir={drill.dir} />}
          {rows.length > 0 && <DrillTable rows={rows} repo={repo.fullName} />}
        </div>
        <aside aria-label="About this drill" className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHead>This drill</CardHead>
            <KeyValue
              rows={[
                ["Repository", repo.name],
                ...(drill.dir ? [["Folder", drill.dir] as [string, ReactNode]] : []),
                ["Commit", drill.headSha.slice(0, 7)],
                ["Took", duration(drill.durationMs)],
                ["Old bugs brought back", rows.length],
                ["Commits searched", f.commits],
                ["Likely fixes found", f.fixes],
                ["Tests that pass here", `${f.steady} of ${f.tests}`],
                ["Type checker", f.types ?? "none"],
              ]}
            />
            {notes.length > 0 && (
              <ul className="m-0 flex list-none flex-col gap-2 border-t border-border-soft px-5 py-4 text-callout text-fg-2">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </Card>
          {aside}
        </aside>
      </div>
    </div>
  );
}
