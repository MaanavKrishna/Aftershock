import type { CSSProperties } from "react";
import { n } from "./bench";

type Shape = { w: number; h: number; field: number; rows: number; gap: number; r: number; types: number; gate: number; bar: number; scale: number; peaks: number };
const WIDE: Shape = { w: 1200, h: 212, field: 240, rows: 20, gap: 9.2, r: 1.8, types: 872, gate: 1012, bar: 8, scale: 1, peaks: 190 };
const PHONE: Shape = { w: 358, h: 224, field: 54, rows: 34, gap: 6, r: 1.25, types: 290, gate: 324, bar: 6, scale: 0.85, peaks: 92 };

const START = 250;
const TRACE = 2100;

const bump = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));
/** Deterministic jitter so server and client draw the same trace. */
const jitter = (i: number) => Math.abs(Math.sin(i * 12.9898) * 0.5 + Math.sin(i * 4.1414) * 0.5);

/** The bug's trace: as loud when it leaves the tests as when it went in, because nothing stopped it. */
function trace(s: Shape): string {
  const step = s.w / s.peaks;
  const pts: string[] = [];
  for (let x = 0, i = 0; x < s.gate; x += step, i++) {
    const at = (x / s.gate) * 100;
    const amp = s.scale * (10 + 56 * bump(at, 12, 5) + 58 * bump(at, 35, 8) + 34 * bump(at, 50, 5) + 62 * bump(at, 65, 8) + 56 * bump(at, 92, 6)) * (0.55 + 0.45 * jitter(i));
    pts.push(`${i ? "L" : "M"}${x.toFixed(1)} ${(s.h / 2 + (i % 2 ? 1 : -1) * amp).toFixed(1)}`);
  }
  return `${pts.join(" ")} L${s.gate} ${s.h / 2}`;
}

const vars = (delay: number, dur?: number) => ({ "--trace-delay": `${Math.round(delay)}ms`, ...(dur ? { "--trace-dur": `${Math.round(dur)}ms` } : {}) }) as CSSProperties;

function Drawing({ s, tests, id, className }: { s: Shape; tests: number; id: string; className: string }) {
  const cols = Math.floor(tests / s.rows);
  const rest = tests % s.rows;
  const top = (s.h - s.rows * s.gap) / 2;
  const width = (cols + (rest ? 1 : 0)) * s.gap;
  const reach = (x: number) => START + TRACE * (x / s.gate);
  const field = (fill: string) => (
    <>
      <rect x={s.field} y={top} width={cols * s.gap} height={s.rows * s.gap} fill={`url(#${fill})`} />
      {rest > 0 && <rect x={s.field + cols * s.gap} y={top} width={s.gap} height={rest * s.gap} fill={`url(#${fill})`} />}
    </>
  );
  return (
    <svg viewBox={`0 0 ${s.w} ${s.h}`} className={`h-auto w-full ${className}`} aria-hidden="true">
      <defs>
        {[["wait", "fill-border-strong"], ["pass", "fill-fg-3"]].map(([k, cls]) => (
          <pattern key={k} id={`${id}-${k}`} x={s.field} y={top} width={s.gap} height={s.gap} patternUnits="userSpaceOnUse">
            <circle cx={s.gap / 2} cy={s.gap / 2} r={s.r} className={cls} />
          </pattern>
        ))}
      </defs>
      <line x1="0" x2={s.w} y1={s.h / 2} y2={s.h / 2} className="stroke-border" strokeWidth="1" />
      {field(`${id}-wait`)}
      <g className="trace-pass" style={vars(reach(s.field), (TRACE * width) / s.gate)}>{field(`${id}-pass`)}</g>
      <line x1={s.types} x2={s.types} y1={top} y2={s.h - top} className="stroke-fg-3" strokeWidth={s.scale * 1.5} strokeDasharray={`${s.gap * 0.6} ${s.gap * 0.4}`} />
      <line x1={s.gate} x2={s.w} y1={s.h / 2} y2={s.h / 2} pathLength={1} className="trace-draw stroke-proven" strokeWidth="2" style={vars(START + TRACE + 150, 500)} />
      <path d={trace(s)} pathLength={1} fill="none" strokeWidth={s.scale * 2} strokeLinejoin="round" className="trace-draw stroke-recur" style={vars(START, TRACE)} />
      <rect x={s.gate - s.bar / 2} y={top} width={s.bar} height={s.rows * s.gap} rx={s.bar / 2} className="trace-mark fill-proven" style={vars(START + TRACE - 350)} />
    </svg>
  );
}

const KEYS = {
  bug: <path d="M1 10 4 3l3 15 3-13 3 9 2-6 4 2" className="stroke-recur" strokeWidth="1.75" fill="none" strokeLinejoin="round" />,
  tests: <g className="fill-fg-3">{[4, 10, 16].flatMap((x) => [4, 10, 16].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.6" />))}</g>,
  types: <line x1="10" x2="10" y1="2" y2="18" className="stroke-fg-3" strokeWidth="1.75" strokeDasharray="4 2.5" />,
  gate: <rect x="7" y="2" width="6" height="16" rx="3" className="fill-proven" />,
};

function Label({ k, title, children, tone = "text-fg" }: { k: keyof typeof KEYS; title: string; children: React.ReactNode; tone?: string }) {
  return (
    <li className="grid grid-cols-[20px_1fr] gap-x-3 md:block">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="md:hidden">{KEYS[k]}</svg>
      <span className="flex flex-col gap-0.5">
        <span className={`text-ui font-semibold ${tone}`}>{title}</span>
        <span className="text-callout text-fg-2">{children}</span>
      </span>
    </li>
  );
}

/**
 * One real past bug on its way through a project's checks: past every test (one dot each), past the type checker, and
 * stopped by the new test. Drawn once; under reduced motion it is simply there.
 */
export function BugTrace({ tests, fix, repo, caption }: { tests: number; fix: string; repo: string; caption?: React.ReactNode }) {
  return (
    <figure className="m-0 flex flex-col" aria-label={`An old bug in ${repo} comes back. ${n(tests)} tests and the type checker don't notice it. A new test stops it.`}>
      <ol className="m-0 grid list-none gap-4 p-0 md:grid-cols-[18.5%_47.5%_13.5%_1fr] md:gap-x-[1%]">
        <Label k="bug" title="An old bug comes back" tone="text-recur">Its fix, <span className="font-mono text-fg">{fix}</span>, is undone in today’s code.</Label>
        <Label k="tests" title={`${n(tests)} tests run. None of them notice.`}>One dot is one of {repo}’s own tests.</Label>
        <Label k="types" title="Nor do the types">The type checker has nothing new to say.</Label>
        <Label k="gate" title="The new test stops it" tone="text-proven">Fails 3 of 3 with the bug, passes 3 of 3 without.</Label>
      </ol>
      <Drawing s={WIDE} tests={tests} id="bt-w" className="mt-6 hidden md:block" />
      <Drawing s={PHONE} tests={tests} id="bt-p" className="order-first mx-auto mb-6 max-w-[440px] md:hidden" />
      {caption && <figcaption className="mt-5 text-callout text-fg-3">{caption}</figcaption>}
    </figure>
  );
}
