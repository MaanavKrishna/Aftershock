import type { CSSProperties, ReactNode } from "react";
import type { Arranged, DrillGroup, DrillItem } from "@/lib/domain/drill";
import { frontOf, GROUND, HEIGHT, LAYER, SKY, tremor, WIDTH } from "@/lib/domain/tremor";

export type ChartItem = Arranged<DrillItem> & { fixSha: string; title: string };
/** More columns than this would only be a texture. The table always has every one. */
const MOST = 48;

type Look = { line: string; mark: "crest" | "ring" | "cap" | "unsure"; markCls: string; dash?: string; calm?: boolean };
const HELD: Look = { line: "stroke-fg-3", mark: "cap", markCls: "bg-proven" };
const look = (x: ChartItem): Look => {
  if (x.group === "gap") return x.outcome === "through" ? { line: "stroke-recur", mark: "crest", markCls: "bg-recur" } : { line: "stroke-inconclusive", mark: "ring", markCls: "border-inconclusive", dash: "5 2.5" };
  if (x.group === "dismissed") return { line: "stroke-fg-3", mark: "ring", markCls: "border-fg-3", dash: "2 3", calm: true };
  return x.group === "unclear" ? { line: "stroke-fg-3", mark: "unsure", markCls: "text-fg-2", dash: "2 3" } : HELD;
};

function Mark({ kind, cls }: { kind: Look["mark"]; cls: string }) {
  if (kind === "cap") return <span className={`block h-1 w-full max-w-4 rounded-full ${cls}`} />;
  if (kind === "ring") return <span className={`block h-2.5 w-2.5 shrink-0 rounded-full border-2 bg-s1 ${cls}`} />;
  if (kind === "unsure") return <span className={`text-caption font-semibold ${cls}`}>?</span>;
  return <span className={`block h-2.5 w-2.5 shrink-0 rotate-45 ${cls}`} />;
}

function Column({ x, i, first }: { x: ChartItem; i: number; first: boolean }) {
  const l = look(x);
  const front = frontOf(x.group);
  return (
    // For the mouse only: the table below says the same with real links.
    <a href={x.group === "gap" ? `#gap-${x.fixSha}` : `#fix-${x.fixSha}`} tabIndex={-1} title={x.title} className={`relative block max-w-20 rounded-chip transition-colors duration-150 hover:bg-signal-soft ${x.number ? "min-w-4 flex-[1.4]" : "min-w-0 flex-1"} ${first && i > 0 ? "ml-1.5 sm:ml-3" : ""}`} style={{ height: HEIGHT }}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" className="tremor-rise absolute inset-0 mx-auto h-full w-full max-w-9" style={{ "--tremor-delay": `${Math.min(i * 22, 700)}ms` } as CSSProperties}>
        <path d={tremor(x.fixSha, front, l.calm)} fill="none" strokeWidth={x.group === "gap" ? 1.75 : 1.25} strokeLinejoin="round" strokeDasharray={l.dash} vectorEffect="non-scaling-stroke" className={l.line} />
      </svg>
      <span className="absolute inset-x-px flex -translate-y-1/2 justify-center" style={{ top: x.group === "unclear" ? front - 6 : front }}>
        <Mark kind={l.mark} cls={l.markCls} />
      </span>
      {x.number && <span className="absolute inset-x-0 top-0 text-center text-caption font-semibold tabular-nums text-fg">{x.number}</span>}
    </a>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One layer of the ground: a check of the project, with how many old bugs stopped there. */
function Layer({ top, height, label, note, className }: { top: number; height: number; label: string; note?: string; className: string }) {
  return (
    <div className={`absolute inset-x-0 flex flex-col justify-center border-t px-3 sm:px-5 ${className}`} style={{ top, height }}>
      <span className="w-20 text-caption font-medium leading-tight text-fg sm:w-36 sm:text-callout">{label}</span>
      {note && <span className="w-20 text-caption text-fg-3 sm:w-36">{note}</span>}
    </div>
  );
}

function Key({ mark, line, dash, children }: { mark: Look["mark"]; line: string; dash?: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden="true" className="flex w-4 flex-col items-center">
        <Mark kind={mark} cls={mark === "crest" ? "bg-recur" : mark === "ring" ? (line === "stroke-fg-3" ? "border-fg-3" : "border-inconclusive") : mark === "cap" ? "bg-proven" : "text-fg-2"} />
        {mark !== "unsure" && (
          <svg width="16" height="10" viewBox="0 0 16 10">
            <path d="M8 0v10" strokeWidth="1.5" strokeDasharray={dash} className={line} />
          </svg>
        )}
      </span>
      {children}
    </li>
  );
}

/**
 * Every old bug of a drill as a tremor. It starts in the ground and rises through the project's checks: it stops at the one that
 * noticed, or breaks the surface when nothing did. A picture of the table on the same page, which is what screen readers get.
 */
export function TremorChart({ items, types }: { items: ChartItem[]; types: string | null }) {
  const n = (...g: DrillGroup[]) => items.filter((x) => g.includes(x.group)).length;
  const shown = items.slice(0, MOST);
  const through = items.some((x) => x.group === "gap" && x.outcome === "through");
  const leads = items.some((x) => x.group === "gap" && x.outcome === "lead");
  const here = (k: number) => (k ? `${k} stopped` : "None");
  return (
    <figure className="m-0">
      <div aria-hidden="true" className="relative overflow-hidden" style={{ height: HEIGHT }}>
        <Layer top={0} height={SKY} label="Nothing noticed" note={n("gap") ? plural(n("gap"), "bug") : "None"} className="border-transparent" />
        <Layer top={SKY} height={LAYER} label="Its own test" note={here(n("own-test", "closed"))} className="border-t-2 border-fg-3 bg-s2/60" />
        <Layer top={SKY + LAYER} height={LAYER} label={types ?? "Type checker"} note={types ? here(n("types")) : "Not run"} className="border-border bg-s2" />
        <Layer top={SKY + LAYER * 2} height={LAYER} label="Other tests" note={here(n("tests"))} className="border-border bg-s3/70" />
        <Layer top={SKY + LAYER * 3} height={GROUND} label="The old bug" className="border-border-strong bg-s3" />
        <div className="absolute inset-y-0 left-24 right-2 flex sm:left-44 sm:right-5">
          {shown.map((x, i) => (
            <Column key={x.fixSha} x={x} i={i} first={x.group !== shown[i - 1]?.group} />
          ))}
        </div>
      </div>
      <figcaption className="flex flex-col gap-2.5 border-t border-border-soft px-3 py-3 text-caption text-fg-2 sm:px-5">
        <span className="sr-only">A picture of the table on this page.</span>
        <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1.5 p-0">
          {through && <Key mark="crest" line="stroke-recur">Proven bug, nothing noticed</Key>}
          {leads && <Key mark="ring" line="stroke-inconclusive" dash="4 2">Lead: nothing noticed, may not be a bug</Key>}
          {n("own-test", "types", "tests", "closed") > 0 && <Key mark="cap" line="stroke-fg-3">Stopped by what noticed it</Key>}
          {n("dismissed") > 0 && <Key mark="ring" line="stroke-fg-3" dash="2 2">Dismissed</Key>}
          {n("unclear") > 0 && <Key mark="unsure" line="stroke-fg-3">Couldn’t be judged</Key>}
        </ul>
        {items.length > MOST && <span>The picture shows {MOST} of {plural(items.length, "old bug")}. The table has all of them.</span>}
      </figcaption>
    </figure>
  );
}
