import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TremorChart } from "@/components/app/drills/TremorChart";
import { PROJECTS, projectDrill, type Undone } from "@/components/site/bench";
import { Band, C, MoreLink, PageHero, SectionHead } from "@/components/site/Section";
import { TryIt } from "@/components/site/TryIt";
import { Verdict, type VerdictKind } from "@/components/ui/Verdict";
import { arrange, headlineOf, summaryOf } from "@/lib/domain/drill";

type Props = { params: Promise<{ project: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => PROJECTS.filter((p) => p.ran).map((p) => ({ project: p.name }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { project } = await params;
  return { title: `${project}: a real drill`, description: `Past bug fixes in ${project}, undone one at a time in its own code, and what noticed each one.`, alternates: { canonical: `/bench/${project}` } };
}

const WHAT: Record<Undone["outcome"], [VerdictKind, string]> = {
  lead: ["inconclusive", "Nothing"], "own-test": ["healthy", "Its own test"], tests: ["healthy", "Another test"], types: ["healthy", "Type checker"], unclear: ["skipped", "Can’t tell"],
};
const x = (s: string) => s.split(/(`[^`]+`)/).map((p, i) => (p.startsWith("`") ? <C key={i}>{p.slice(1, -1)}</C> : p));

/** What was done about the fixes nothing noticed, in one sentence. */
function became(l: Undone[]): string {
  const [test, skipped] = (["test", "skipped"] as const).map((k) => l.filter((r) => r.after?.kind === k).length);
  if (!test && !skipped) return "";
  return ` Afterwards, ${[test ? `${test} of the unnoticed ones got a proven test` : "", skipped ? `${skipped} ${test ? "" : "of the unnoticed ones "}${skipped === 1 ? "was" : "were"} judged not worth one` : ""].filter(Boolean).join(" and ")}.`;
}

function Came({ of: r }: { of: Undone }) {
  if (r.after?.kind === "test") return <><span className="font-medium text-fg">Got a proven test{r.after.by ? ` from ${r.after.by}` : ""}.</span> Without it: {x(r.after.text)}</>;
  if (r.after?.kind === "skipped") return <><span className="font-medium text-fg">Not worth a test.</span> {x(r.after.text)}</>;
  if (r.after) return <>{r.after.text}</>;
  if (r.outcome === "unclear") return <>The run gave no clear answer.</>;
  return <span className="font-mono text-callout [overflow-wrap:anywhere]">{r.by[0] ?? ""}</span>;
}

/** One project of the results, shown the way the app shows a team its own drill. */
export default async function Project({ params }: Props) {
  const d = projectDrill((await params).project);
  if (!d) notFound();
  const ran = new Date(0); // nothing was closed or dismissed when the drill ran
  const rows = arrange(d.results.map((r) => ({ ...r, state: "open" as const, stateAt: null, fixedOn: r.date, fixSha: r.fix })), ran);
  return (
    <>
      <PageHero eyebrow="A real drill" title={d.name} lede={<p className="m-0">{headlineOf(rows)} {summaryOf(rows)}{became(d.results)}</p>}>
        <p className="m-0 text-callout text-fg-3">
          {d.tests.toLocaleString("en-US")} tests, at commit <a className="font-mono text-fg-2 underline decoration-border-strong underline-offset-4" href={`${d.url}/tree/${d.commit}`} rel="noopener">{d.commit.slice(0, 7)}</a>. It took {Math.max(1, Math.round(d.minutes))} minutes{d.setting ? <>, with <C>{d.setting}</C></> : ""}.
        </p>
      </PageHero>

      <Band tone="s1" labelledBy="drill-h">
        <SectionHead id="drill-h" title="How far each old bug got" lede="We undid each fix in today’s code and ran the project’s checks. A bug stops at the check that noticed it, or breaks the surface when none did." />
        <div className="overflow-hidden rounded-stage border border-border bg-s1 shadow-e1">
          <TremorChart items={rows} types={d.types} />
        </div>
      </Band>

      <Band labelledBy="all-h">
        <SectionHead id="all-h" title={`All ${rows.length} of them`} lede="Half of the places went to fixes that came with their own test, so expect many here to be stopped by it." />
        <ul className="m-0 flex list-none flex-col border-b border-border-soft p-0">
          {rows.map((r) => (
            <li key={r.fix} id={`${r.group === "gap" ? "gap" : "fix"}-${r.fix}`} className="grid scroll-mt-20 gap-x-8 gap-y-2 border-t border-border-soft py-5 target:bg-signal-soft md:grid-cols-[2rem_1fr_1.2fr_9rem]">
              <span className="hidden text-ui font-semibold tabular-nums text-fg md:block">{r.number}</span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-body font-medium text-fg [overflow-wrap:anywhere]">{r.title}</span>
                <span className="flex flex-wrap items-center gap-x-2 text-callout text-fg-3">
                  <a href={`${d.url}/commit/${r.fix}`} rel="noopener" aria-label={`The fix: ${r.title}`} className="inline-flex min-h-6 items-center font-mono text-signal">{r.fix}</a> {r.date}
                </span>
              </span>
              <span className="min-w-0 text-ui text-fg-2"><Came of={r} /></span>
              <span className="md:text-right"><span className="sr-only">Noticed by: </span><Verdict kind={WHAT[r.outcome][0]} label={WHAT[r.outcome][1]} size="sm" /></span>
            </li>
          ))}
        </ul>
        <div className="mt-8 flex flex-wrap gap-x-6"><MoreLink href="/bench#projects">The other projects</MoreLink><MoreLink href="/docs/drill#what-the-results-mean">What the results mean</MoreLink></div>
      </Band>

      <Band tone="s1" labelledBy="yours-h">
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <SectionHead id="yours-h" title="Now try yours" lede="One download. You need Docker, and a project tested with pytest, Vitest or Jest." />
          <TryIt className="bg-canvas" />
        </div>
      </Band>
    </>
  );
}
