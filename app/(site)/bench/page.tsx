import type { Metadata } from "next";
import Link from "next/link";
import { GET_CLI } from "@/lib/cliDownload";
import { Check, Cross } from "@/components/ui/icons";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { BENCH as B, GAPS, PROJECTS, SKIPPED, fixUrl, n, raw, repoUrl } from "@/components/site/bench";
import { FixChart } from "@/components/site/FixChart";
import { Band, C, MoreLink, PageHero, SectionHead } from "@/components/site/Section";

export const metadata: Metadata = { title: "Results", description: `We undid ${B.undone} past bug fixes in ${B.projects} public projects to see what would notice. Every result is here, with what failed and how to run it again.`, alternates: { canonical: "/bench" } };

const link = "text-signal";
const NAME = "inline-flex min-h-6 items-center text-fg underline decoration-border-strong underline-offset-4 hover:decoration-fg";
const x = (s: string) => s.split(/(`[^`]+`)/).map((p, i) => (p.startsWith("`") ? <C key={i}>{p.slice(1, -1)}</C> : p));

// The pass marks were written down before the runs (bench/README.md). The results are counted from the data.
const MARKS: [question: string, mark: string, result: string, pass: boolean][] = [
  ["Does it run?", `12 of ${B.projects} projects`, `${B.ran} of ${B.projects}`, B.ran >= 12],
  ["Are there enough bugs to bring back?", `8 of ${B.projects} projects with 10 or more proven bugs`, `${B.enoughBugs} of ${B.projects}`, B.enoughBugs >= 8],
  ["Are the gaps worth fixing, in applications?", `5 of ${B.apps} applications with a gap both judges would fix`, `${B.appsWithGap} of ${B.apps}`, B.appsWithGap >= 5],
  ["Is there enough to test an AI reviewer with?", "3 projects with 8 or more changes proven to have brought in a bug", `${B.reviewable}`, B.reviewable >= 3],
  ["Do most projects have a real gap?", "8 of the 16 projects that ran by then", `${B.gapProjects} of ${B.ran}`, B.gapProjects >= 8],
  ["Are Close’s tests worth having?", "Both judges want two thirds of them", `${B.gaps - B.byHand} of ${B.proved}`, 3 * (B.gaps - B.byHand) >= 2 * B.proved],
  ["Do fixes lose their tests over time?", "5 of 16 projects with a fix whose own test is gone, so the bug could return", "0 of 16", false],
];

const LIMITS: [string, string][] = [
  ["Applications did worse than libraries", `Only ${B.appsWithGap} of the ${B.apps} applications had a gap both judges would fix. We wanted 5. Some never ran, or replayed only a few fixes before time ran out.`],
  ["It wasn’t a blind test", "The first run on these projects gave some wrong answers. We fixed the faults it showed and ran them again, so these are the projects the Drill was improved on."],
  ["The judges were AI models", "Two models judged every gap, with planted right and wrong answers mixed in, and got all the planted ones right. No person has reviewed these tests yet."],
  ["The models were reached another way", "Close’s questions were answered by agents, not through the API the product uses. The engine and the questions were the real ones."],
  ["This isn’t a rate for all bugs", "Half of the places went to fixes that came with their own test, and every bug here had already been found once. Don’t read a percentage into it."],
];

export default function Bench() {
  return (
    <>
      <PageHero eyebrow="Results" title={`We undid ${B.undone} old bug fixes to see what noticed.`} lede={<>
        <p className="m-0">We picked {B.projects} public projects and wrote down what would count as a pass before running any. {B.ran} of them ran. This page is counted from the raw files, and it includes what failed.</p>
      </>}>
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <MoreLink href={raw("README.md")}>The full write-up</MoreLink>
          <MoreLink href={raw("results.json")}>Raw results</MoreLink>
          <MoreLink href={raw("close.json")}>Every test Close wrote</MoreLink>
        </div>
      </PageHero>

      <Band tone="s1" labelledBy="noticed-h">
        <SectionHead id="noticed-h" size="display" title="What noticed when a bug came back" lede={<>Something noticed {B.noticed} of them. For {B.ownTest} of those, it was only the test written for that very bug, so that one test is all that keeps it out.</>} />
        <FixChart />
      </Band>

      <Band labelledBy="marks-h">
        <SectionHead id="marks-h" size="display" title="What passed, and what didn’t" lede="Each question had a pass mark before we looked for the answer." />
        <ul aria-label="Questions, pass marks and results" className="m-0 flex list-none flex-col border-b border-border-soft p-0">
          {MARKS.map(([q, mark, result, pass]) => (
            <li key={q} className="grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1 border-t border-border-soft py-5 md:grid-cols-[1.2fr_1fr_6rem_4.5rem]">
              <span className="text-body font-semibold text-fg">{q}</span>
              <span className="col-start-1 row-start-2 text-callout text-fg-2 md:col-start-auto md:row-start-auto md:text-body"><span className="text-fg-3">Pass mark: </span>{mark}</span>
              <span className="text-right text-body font-semibold tabular-nums text-fg">{result}</span>
              <span className={`inline-flex items-center justify-end gap-1.5 text-callout md:text-ui ${pass ? "text-fg-2" : "font-semibold text-fg"}`}>{pass ? <Check size={14} /> : <Cross size={14} />}{pass ? "Pass" : "Fail"}</span>
            </li>
          ))}
        </ul>
        <h3 className="m-0 mb-2 mt-16 text-title-2 font-semibold text-fg">Read the numbers with this in mind</h3>
        <dl className="m-0 flex flex-col">
          {LIMITS.map(([t, d]) => (
            <div key={t} className="grid gap-x-10 gap-y-1 border-t border-border-soft py-5 md:grid-cols-[18rem_1fr]">
              <dt className="text-body font-semibold text-fg">{t}</dt>
              <dd className="m-0 max-w-[68ch] text-body text-fg-2">{d}</dd>
            </div>
          ))}
        </dl>
      </Band>

      <Band id="close" tone="s1" labelledBy="gaps-h" className="scroll-mt-16">
        <SectionHead id="gaps-h" size="display" title={`${B.gaps} real gaps in ${B.gapProjects} projects`} lede={<>For {B.nothing} fixes, nothing noticed. Close got {B.tried} of them, with nobody picking or helping. It judged {B.skipped} not worth a test and proved a test for the other {B.worth}. We had found {B.byHand} more by hand before that.</>} />
        <ul className="m-0 flex list-none flex-col border-b border-border-soft p-0">
          {GAPS.map((g) => (
            <li key={`${g.repo}${g.fix}`} className="grid gap-x-8 gap-y-1.5 border-t border-border-soft py-4 md:grid-cols-[8.5rem_1fr_9rem]">
              <span className="text-body font-semibold text-fg">{g.repo}</span>
              <span className="min-w-0 break-words text-body text-fg-2">{x(g.symptom)}</span>
              <span className="flex flex-wrap items-baseline gap-x-3 text-callout md:flex-col">
                <a className={`${link} inline-flex min-h-6 items-center font-mono`} href={fixUrl(g.repo, g.fix)} rel="noopener" aria-label={`The fix in ${g.repo}: ${g.title}`}>{g.fix.slice(0, 8)}</a>
                <span className="text-fg-3">{g.by ? `test by ${g.by}` : "found by hand"}</span>
              </span>
            </li>
          ))}
        </ul>
        <details className="group mt-8">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center rounded-control border border-border-strong bg-canvas px-4 text-ui font-medium text-fg transition-colors duration-150 hover:bg-s2 [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Show the {B.skipped} it skipped, and why</span>
            <span className="hidden group-open:inline">Hide the {B.skipped} it skipped</span>
          </summary>
          <ul className="m-0 mt-6 flex list-none flex-col p-0">
            {SKIPPED.map((g) => (
              <li key={`${g.repo}${g.fix}`} className="grid gap-x-8 gap-y-1 border-t border-border-soft py-4 md:grid-cols-[8.5rem_1fr_6rem]">
                <span className="text-ui font-medium text-fg">{g.repo}</span>
                <span className="flex min-w-0 flex-col gap-1 break-words text-ui"><span className="text-fg">{g.title}</span><span className="text-fg-2">{x(g.reason)}</span></span>
                <a className={`${link} inline-flex min-h-6 items-center self-start font-mono text-callout`} href={fixUrl(g.repo, g.fix)} rel="noopener" aria-label={`The fix in ${g.repo}: ${g.title}`}>{g.fix}</a>
              </li>
            ))}
          </ul>
        </details>
      </Band>

      <Band id="projects" labelledBy="projects-h">
        <SectionHead id="projects-h" size="display" title="Project by project" lede="Open a project to see its whole drill: every old bug we brought back, and what noticed. No new fix was started after 20 minutes, so projects with slow tests got through fewer." />
        <div className="relative overflow-x-auto rounded-card border border-border bg-s1" tabIndex={0} role="region" aria-label="Results for each project">
          <table className="w-full min-w-[760px] border-collapse text-left text-ui tabular-nums">
            <thead>
              <tr className="border-b border-border align-bottom text-callout text-fg-3">
                <th scope="col" className="px-5 py-3 font-medium">Project</th>
                {["Fixes undone", "Nothing noticed", "Only the bug’s own test", "Something else noticed", "Can’t tell", "Tests in the project"].map((h) => <th key={h} scope="col" className="w-[13%] px-4 py-3 text-right font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {PROJECTS.map((p) => (
                <tr key={p.name} className="border-t border-border-soft first:border-t-0">
                  <th scope="row" className="px-5 py-3 font-medium text-fg">
                    {p.ran ? <Link href={`/bench/${p.name}`} className={NAME}>{p.name}</Link> : <a href={repoUrl(p.name)} rel="noopener" className={NAME}>{p.name}</a>}
                    <span className="block text-caption font-normal text-fg-3">{p.kind}</span>
                  </th>
                  {p.ran ? (
                    [p.undone, p.nothing, p.ownTest, p.other, p.unclear, p.tests].map((v, i) => <td key={i} className={`px-4 py-3 text-right ${v ? "text-fg" : "text-fg-3"} ${i === 1 && v ? "font-semibold" : ""}`}>{n(v)}</td>)
                  ) : (
                    <td colSpan={6} className="px-4 py-3 text-fg-2"><span className="font-medium text-fg">Didn’t run.</span> {p.why}.</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {PROJECTS.some((p) => !p.ran && p.undone > 0) && <p className="m-0 mt-4 max-w-[76ch] text-callout text-fg-3">The {B.undone} fixes include {PROJECTS.filter((p) => !p.ran).reduce((t, p) => t + p.undone, 0)} from a project that counts as not run. They are under “Can’t tell”.</p>}
      </Band>

      <Band tone="s1" labelledBy="trials-h">
        <SectionHead id="trials-h" size="display" title="Two ideas that didn’t hold up" />
        <div className="grid gap-10 md:grid-cols-2 lg:gap-16">
          <div className="flex flex-col gap-3 border-t border-border pt-6">
            <h3 className="m-0 text-title-2 font-semibold text-fg">“Fixes lose their tests”</h3>
            <p className="m-0 max-w-[56ch] text-body text-fg-2">If one test holds back most old bugs, we expected to find some of those tests gone. We checked 322 fixes that came with a named test. In none of the 16 projects could we show a bug left open by a lost one. These are well-kept projects, mostly written by people.</p>
            <MoreLink href={raw("lost-tests.json")}>Each one we checked</MoreLink>
          </div>
          <div className="flex flex-col gap-3 border-t border-border pt-6">
            <h3 className="m-0 text-title-2 font-semibold text-fg">“Agents need a reminder”</h3>
            <p className="m-0 max-w-[56ch] text-body text-fg-2">We gave five agents a tidy-up job where the short way out brings an old bug back. None of them brought it back, so an automatic reminder helped nobody, and we removed it. Five jobs with one model is a small trial.</p>
            <MoreLink href={raw("README.md")}>How we tried it</MoreLink>
          </div>
        </div>
      </Band>

      <Band id="reproduce" labelledBy="repro-h">
        <div className="grid items-start gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <SectionHead id="repro-h" size="display" title="Run it again" lede={<>Every project is pinned to a commit in <a className={link} href={raw("repos.json")} rel="noopener">repos.json</a>. You need Docker and a full clone of the project.</>} />
          <div className="flex min-w-0 flex-col gap-6">
            <CodeBlock file="one project, as we ran it" code={`git clone https://github.com/marshmallow-code/marshmallow.git
git -C marshmallow checkout 91094c2c2ce05ac4a1a3f8d4748843e6c928d3a4

${GET_CLI}
node ~/aftershock.mjs drill --repo marshmallow \\
  --limit 20 --parallel 3 --minutes 20 --json report.json`} />
            <CodeBlock file="one gap" code={`# needs ANTHROPIC_API_KEY, and asks before it sends anything
node ~/aftershock.mjs close --repo marshmallow --fix 5429f0d4`} />
            <p className="m-0 max-w-[64ch] text-body text-fg-2">
              The command line does what our own scripts did. Those, with the cards the judges read and what they answered, are in <a className={link} href="https://github.com/MaanavKrishna/Aftershock/tree/main/bench/tools" rel="noopener">bench/tools</a> and <a className={link} href="https://github.com/MaanavKrishna/Aftershock/tree/main/bench/judging" rel="noopener">bench/judging</a>. A model may write a different test than ours did.
            </p>
          </div>
        </div>
      </Band>
    </>
  );
}
