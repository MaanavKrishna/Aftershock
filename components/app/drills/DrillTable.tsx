import type { ReactNode } from "react";
import { reopenGap } from "@/app/(app)/actions/drills";
import { buttonClass } from "@/components/ui/Button";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Table, Td, Th, THead, Tr } from "@/components/ui/Table";
import { Verdict, type VerdictKind } from "@/components/ui/Verdict";
import type { DrillGroup } from "@/lib/domain/drill";
import { day } from "@/lib/format";
import { Breakable } from "./Breakable";
import { FixMeta } from "./FixMeta";
import type { Row } from "./GapList";

const WHAT: Record<DrillGroup, [VerdictKind, string]> = {
  gap: ["inconclusive", "Nothing"],
  closed: ["proven", "Closed since"],
  "own-test": ["healthy", "Its own test"],
  types: ["healthy", "Type checker"],
  tests: ["healthy", "Other tests"],
  dismissed: ["rejected", "Dismissed"],
  unclear: ["skipped", "Can’t tell"],
};

function detail(r: Row): ReactNode {
  if (r.group === "gap") return r.outcome === "through" ? "A proven bug. Nothing failed when it came back." : "A lead. Nothing failed, and no test proves it was a bug.";
  if (r.group === "unclear") return r.reason ? `${r.reason}.` : "The run gave no clear answer.";
  if (r.group === "closed") return r.testPath ? <>Nothing noticed in this drill. A test was proven afterwards: <Breakable text={r.testPath} /></> : "Nothing noticed in this drill. A test you have now does.";
  if (r.group === "dismissed") {
    const who = r.stateFrom === "close" ? "aftershock close" : (r.stateByName ?? "A former member");
    return (
      <span className="flex flex-col items-start gap-1.5">
        <span>
          Nothing noticed. {who}: “{r.stateReason}”{r.stateAt && `, ${day(r.stateAt.toISOString().slice(0, 10))}`}
        </span>
        <form action={reopenGap}>
          <input type="hidden" name="resultId" value={r.id} />
          <SubmitButton className={buttonClass("secondary", "sm")} pendingLabel="Opening…">
            Open again<span className="sr-only">: {r.title}</span>
          </SubmitButton>
        </form>
      </span>
    );
  }
  const [file, name] = r.by[0]?.split(/::(.*)/s) ?? [""];
  return (
    <span className="flex flex-col">
      {name && <span className="text-fg"><Breakable text={name} /></span>}
      <span>
        <Breakable text={file} />
        {r.noticed > 1 && ` and ${r.noticed - 1} more`}
      </span>
    </span>
  );
}

/** Every old bug of a drill, gaps first. The same facts as the picture, in words. */
export function DrillTable({ rows, repo }: { rows: Row[]; repo: string }) {
  return (
    <section aria-labelledby="all-h" id="all" className="flex scroll-mt-20 flex-col gap-3">
      <h2 id="all-h" tabIndex={-1} className="m-0 text-title-3 font-semibold text-fg">
        Every old bug in this drill
      </h2>
      <Table label="Old bugs and what noticed them">
        <THead>
          <tr>
            <Th>Old bug</Th>
            <Th>What noticed</Th>
            <Th className="max-md:hidden">Details</Th>
          </tr>
        </THead>
        <tbody>
          {rows.map((r) => {
            const [kind, label] = WHAT[r.group];
            return (
              <Tr key={r.id} id={`fix-${r.fixSha}`} className="scroll-mt-20 target:bg-signal-soft">
                <Td className="min-w-40 py-3 align-top md:w-2/5">
                  <span className="flex flex-col gap-0.5">
                    <span tabIndex={-1} data-title className="break-words font-medium text-fg">{r.title}</span>
                    <FixMeta r={r} repo={repo} files={false} />
                    <span className="mt-1 text-callout text-fg-2 md:hidden">{detail(r)}</span>
                  </span>
                </Td>
                <Td className="py-3 align-top">
                  <Verdict kind={r.outcome === "through" && r.group === "gap" ? "recur" : kind} label={label} size="sm" />
                </Td>
                <Td className="py-3 align-top text-callout max-md:hidden">{detail(r)}</Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </section>
  );
}
