import Link from "next/link";
import { Card, CardHead } from "@/components/ui/Card";
import type { DrillListRow } from "@/lib/db/queries/scope";
import { stamp } from "@/lib/format";

/** Other drills, newest first. */
export function DrillList({ rows, current, footer }: { rows: DrillListRow[]; current: string; footer?: React.ReactNode }) {
  return (
    <Card>
      <CardHead>Drills</CardHead>
      <ul className="m-0 list-none p-2">
        {rows.map(({ drill, repo, total, gaps }) => (
          <li key={drill.id}>
            <Link href={`/drills/${drill.id}`} aria-current={drill.id === current ? "true" : undefined} className={`flex items-baseline justify-between gap-3 rounded-control px-3 py-2.5 no-underline transition-colors duration-150 ease-fl ${drill.id === current ? "bg-s2" : "hover:bg-s2/60"}`}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-ui font-medium text-fg">{repo.name}</span>
                <span className="text-caption text-fg-3">
                  {stamp(drill.startedAt)} · <span className="font-mono">{drill.headSha.slice(0, 7)}</span>
                </span>
              </span>
              <span className="shrink-0 text-callout tabular-nums text-fg-2">
                {gaps || "No"} open {gaps === 1 ? "gap" : "gaps"} in {total}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {footer && <div className="border-t border-border-soft px-5 py-3">{footer}</div>}
    </Card>
  );
}
