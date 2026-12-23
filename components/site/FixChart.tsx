import { BENCH } from "./bench";

const ROWS: [label: string, note: string, count: number, cell: string][] = [
  ["Only the test written for that bug", "Remove or weaken it, and the bug can return", BENCH.ownTest, "bg-fg-3"],
  ["Nothing", "Some are real gaps. Most weren’t worth a test", BENCH.nothing, "border border-fg"],
  ["A test written for something else", "", BENCH.otherTests, "bg-fg-3"],
  ["The type checker", "", BENCH.types, "bg-fg-3"],
  ["Can’t tell", "The run gave no clear answer", BENCH.unclear, "bg-field"],
];

/** What noticed, as one mark for each past fix that was undone. Hollow marks are the ones nothing noticed. */
export function FixChart() {
  return (
    <figure className="m-0">
      <dl className="m-0 flex flex-col">
        {ROWS.map(([label, note, count, cell]) => (
          <div key={label} className="grid grid-cols-[3.5rem_1fr] items-baseline gap-x-4 gap-y-2 border-t border-border-soft py-4 md:grid-cols-[3.5rem_18rem_1fr] md:items-center">
            <dd className="m-0 text-title-1 font-semibold tabular-nums text-fg">{count}</dd>
            <dt className="flex flex-col">
              <span className="text-body font-medium text-fg">{label}</span>
              {note && <span className="text-callout text-fg-3">{note}</span>}
            </dt>
            <dd className="col-span-2 m-0 flex flex-wrap gap-0.5 md:col-span-1" aria-hidden="true">
              {Array.from({ length: count }, (_, i) => <span key={i} className={`h-4 w-1 rounded-xs ${cell}`} />)}
            </dd>
          </div>
        ))}
      </dl>
      <figcaption className="border-t border-border-soft pt-4 text-callout text-fg-3">What noticed when each of {BENCH.undone} past fixes was undone in today’s code. One mark is one fix.</figcaption>
    </figure>
  );
}
