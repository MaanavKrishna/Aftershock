"use client";
import { useEffect, useRef, useState } from "react";

type Gap = { sha: string; title: string };

/**
 * Dismissing a gap, or opening it again, removes the button that was pressed. This says what happened and puts the
 * focus where the work goes on: the gap that took its place, the table when none is left, or the row that was opened.
 */
export function GapFocus({ drill, gaps }: { drill: string; gaps: Gap[] }) {
  const before = useRef({ drill, gaps });
  const [said, setSaid] = useState("");
  useEffect(() => {
    const { drill: last, gaps: was } = before.current;
    before.current = { drill, gaps };
    const gone = was.findIndex((g) => !gaps.some((x) => x.sha === g.sha));
    const back = gaps.find((g) => !was.some((x) => x.sha === g.sha));
    // These buttons change one gap at a time.
    if (last !== drill || Math.abs(gaps.length - was.length) !== 1) return;
    const left = gaps.length ? `${gaps.length} ${gaps.length === 1 ? "gap" : "gaps"} left.` : "No gaps left.";
    setSaid(back ? `Opened again: ${back.title}.` : `Dismissed: ${was[gone].title}. ${left}`);
    if (document.activeElement && document.activeElement !== document.body) return; // someone has moved on already
    const next = back ? document.querySelector<HTMLElement>(`#fix-${back.sha} [data-title]`) : gaps.length ? document.querySelector<HTMLElement>(`#gap-${gaps[Math.min(gone, gaps.length - 1)].sha} h3`) : document.getElementById("all-h");
    next?.focus();
  }, [drill, gaps]);
  return (
    <p role="status" className="sr-only">
      {said}
    </p>
  );
}
