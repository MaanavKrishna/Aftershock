import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/Button";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { Verdict } from "@/components/ui/Verdict";
import { ProofReplay } from "@/components/motion/ProofReplay";
import { BENCH, CASE } from "@/components/site/bench";
import { Output } from "@/components/site/Output";
import { Runs } from "@/components/site/Runs";
import { Band, C, Container, MoreLink, PageHero, SectionHead } from "@/components/site/Section";

export const metadata: Metadata = { title: "Product", description: "Drill finds the old bugs that could come back unnoticed. Close writes the missing tests and proves them. Guard does the same for new incidents on every pull request.", alternates: { canonical: "/product" } };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
// The summary the command printed for this project, from the counts in bench/results.json.
const DRILL = [
  `Brought back ${CASE.undone} past fixes' bugs, one at a time.`,
  `${plural(CASE.nothing, "fix", "fixes")} could be undone without anything failing. These are leads, not proven bugs.`,
  `${plural(CASE.ownTest, "bug", "bugs")} would be caught, but only by the test written for ${CASE.ownTest === 1 ? "it" : "them"}.`,
  `${plural(CASE.other, "bug", "bugs")} would be caught by your other checks.`,
  `${CASE.unclear} could not be judged.`,
];

const RESULTS: [string, string][] = [
  ["Got through", "The bug is proven, and nothing failed when it came back."],
  ["Unproven lead", "Undoing the fix broke nothing, and no test proves it was a bug. It may be a gap, or may never have been a bug."],
  ["Protected by one test", "Only the test written for that bug noticed. If someone removes or weakens it, the bug can return."],
  ["Caught by your other checks", "A test written for something else failed, or the type checker reported it."],
  ["Can’t tell", "The run gave no clear answer. The reason is shown."],
];

const CLOSE: [string, string][] = [
  ["Claude Sonnet 5.6 decides what matters", "It reads the fix and asks whether anyone would notice the bug. Most leads are only wording, types or tidying, so it skips most of them and says why."],
  ["Claude Haiku 5.5 writes one test", "If the test doesn’t work, Haiku repairs it from the real output. Sonnet takes over after three tries."],
  ["Running it decides", "Three runs with the fix undone, three on today’s code, then once more inside your whole test run."],
  ["You read it, and you commit it", "The test is left in your working copy, beside your nearest test. Nothing is committed and no file is replaced."],
];

const RULES: [string, string][] = [
  ["Fail for the right reason", "A test that fails because it calls something the fix added only shows that the code is new. It is refused."],
  ["Test behaviour, not source", "A test must give the same results after an edit that only adds comments, so it can’t count lines or read your files as text."],
  ["Leave other tests alone", "It must do the same job inside your whole test run without upsetting any other test."],
  ["Mixed results are never a pass", "Three of three, both ways. Anything else is not proven."],
];

const GUARD: { title: string; labs?: boolean; body: string }[] = [
  { title: "One check per pull request", body: "Only the tests a change touches run. You get one check and one comment: Recur, Safe, Inconclusive or Skipped, with how close the change comes to past incidents." },
  { title: "Nightly checks", body: "Every proven test runs on your default branch each night. A flaky or failing one is marked, so you know which to trust." },
  { title: "Weekly re-proof", labs: true, body: "The fix is undone on today’s code and the test must fail again. A test that would no longer notice is marked Weak." },
  { title: "Epicenter", body: "Runs the proven test back through your history to find the commit and pull request that brought the bug in." },
  { title: "Seen it before", body: "A new alert that looks like a past incident is linked to it, so you start from the last fix." },
  { title: "Insights and signed evidence", body: "Proof rate, recurrences blocked and the files behind the most incidents. Each incident exports a signed bundle an auditor can check." },
];

export default function Product() {
  return (
    <>
      <PageHero eyebrow="Product" title={<><span className="sm:block">Find the gaps. Close them.</span> Keep them closed.</>} lede="Drill and Close work on the bugs you already fixed, on your own machine. Guard does the same for each new incident, on every pull request.">
        <nav aria-label="On this page" className="flex flex-wrap gap-2">
          {[["#drill", "Drill"], ["#close", "Close"], ["#proof", "How proof works"], ["#guard", "Guard"]].map(([h, l]) => (
            <a key={h} href={h} className="inline-flex min-h-10 items-center rounded-full border border-border bg-s1 px-4 text-ui text-fg-2 no-underline transition-colors duration-150 hover:border-border-strong hover:text-fg">{l}</a>
          ))}
        </nav>
      </PageHero>

      <Band id="drill" tone="s1" labelledBy="drill-h" className="scroll-mt-16">
        <div className="grid items-start gap-12 lg:grid-cols-2 lg:gap-16">
          <div className="flex flex-col">
            <SectionHead id="drill-h" size="display" eyebrow="Drill" title="Bring your old bugs back, and see what notices." lede="It finds likely bug fixes in your history and undoes them one at a time, keeping every later change. Then it runs your tests and type checker. A failure has to repeat to count." tight />
            <p className="m-0 max-w-[58ch] text-body text-fg-2">It runs in Docker with the network cut after install, and needs no account and no key. Expect few bugs to be caught by other tests: every one of them once slipped past the tests you had.</p>
            <div className="mt-6"><MoreLink href="/docs/drill">The Drill guide, with every option</MoreLink></div>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <Output title="aftershock drill" lines={DRILL} mark={[2]} />
            <p className="m-0 text-callout text-fg-3">The summary from our own run on marshmallow.</p>
          </div>
        </div>
        <h3 className="m-0 mb-2 mt-16 text-title-2 font-semibold text-fg">What it can tell you about each bug</h3>
        <dl className="m-0 flex flex-col">
          {RESULTS.map(([t, d]) => (
            <div key={t} className="grid gap-x-10 gap-y-1 border-t border-border-soft py-4 md:grid-cols-[16rem_1fr]">
              <dt className="text-body font-semibold text-fg">{t}</dt>
              <dd className="m-0 max-w-[70ch] text-body text-fg-2">{d}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-12 grid gap-10 border-t border-border pt-10 md:grid-cols-2 lg:gap-16">
          <div className="flex min-w-0 flex-col gap-3">
            <h3 className="m-0 text-title-3 font-semibold text-fg">Which change brought it in?</h3>
            <p className="m-0 max-w-[56ch] text-body text-fg-2">Add <C>--trace</C> and each bug’s own test runs on older versions until it finds where the bug began. If old code can’t run, the report says so.</p>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <h3 className="m-0 text-title-3 font-semibold text-fg">Would your AI reviewer have seen it?</h3>
            <p className="m-0 max-w-[56ch] text-body text-fg-2">Add <C>--reviewer</C> to show a reviewer the real changes that brought in past bugs, mixed with changes that have no known bug. This part sends code to a model, needs a key, and asks first.</p>
          </div>
        </div>
      </Band>

      <Band id="close" labelledBy="close-h" className="scroll-mt-16">
        <SectionHead id="close-h" size="display" eyebrow="Close" title="A test for each gap that matters." lede={<>Give <C>aftershock close</C> the drill’s report. It skips what isn’t worth a test, and writes one for the rest.</>} />
        <ol className="m-0 grid list-none gap-x-16 gap-y-0 p-0 md:grid-cols-2">
          {CLOSE.map(([t, d], i) => (
            <li key={t} className="grid grid-cols-[2rem_1fr] gap-x-3 border-t border-border-soft py-6">
              <span className="pt-0.5 font-mono text-callout text-fg-3">{i + 1}</span>
              <span className="flex flex-col gap-1.5">
                <span className="text-title-3 font-semibold text-fg">{t}</span>
                <span className="max-w-[54ch] text-body text-fg-2">{d}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className="mt-8 grid items-start gap-10 border-t border-border pt-10 lg:grid-cols-2 lg:gap-16">
          <div className="flex min-w-0 flex-col gap-3">
            <h3 className="m-0 text-title-3 font-semibold text-fg">With your own Anthropic key</h3>
            <CodeBlock file="terminal" code={`aftershock drill --json report.json
aftershock close --from report.json`} />
            <p className="m-0 max-w-[58ch] text-callout text-fg-2">It asks before it sends anything: the fix, the files it changed, the two nearest tests and their setup file, and what the new tests print.</p>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <h3 className="m-0 text-title-3 font-semibold text-fg">With no key at all</h3>
            <CodeBlock file="terminal" code={`aftershock prove --today --fix <commit> \\
  --test tests/test_refund.py`} />
            <p className="m-0 max-w-[58ch] text-callout text-fg-2">Write the test yourself, or let your coding agent write it. The proof is the same.</p>
          </div>
        </div>
        <p className="m-0 mt-12 max-w-[70ch] text-body text-fg-2">
          In our trial, Close was given {BENCH.tried} gaps in public projects. It skipped {BENCH.skipped} and proved a test for the other {BENCH.worth}. The models were reached through agents there, not through the API the product uses, and the judges were models too.
        </p>
        <div className="mt-3"><MoreLink href="/bench#close">See all {BENCH.tried}</MoreLink></div>
      </Band>

      <Band id="proof" tone="s1" labelledBy="proof-h" className="scroll-mt-16">
        <SectionHead id="proof-h" size="display" title="How a test gets proven." lede="Run the same test with the bug and without it. If the results don’t flip every time, it isn’t kept. No model gets a say." />
        <ul className="m-0 flex list-none flex-col overflow-hidden rounded-card border border-border bg-canvas p-0">
          {([["Close, for old bugs", "Today’s code, with that one fix undone", "Today’s code"], ["Guard, for new incidents", "The commit before the fix", "The fix"]]).map(([who, a, b]) => (
            <li key={who} className="grid gap-x-8 gap-y-5 border-t border-border-soft p-5 first:border-t-0 md:grid-cols-3 md:p-6">
              <h3 className="m-0 text-title-3 font-semibold text-fg">{who}</h3>
              {([["fail", "With the bug", a, "must fail 3 of 3"], ["pass", "Without it", b, "must pass 3 of 3"]] as const).map(([kind, k, where, what]) => (
                <div key={kind} className="flex flex-col gap-2">
                  <p className="m-0 text-callout text-fg-3">{k}</p>
                  <p className="m-0 text-body text-fg">{where}</p>
                  <p className="m-0 mt-1 flex items-center gap-3 text-ui font-medium text-fg"><Runs kind={kind} />{what}</p>
                </div>
              ))}
            </li>
          ))}
        </ul>
        <dl className="m-0 mt-12 grid gap-x-16 gap-y-8 md:grid-cols-2">
          {RULES.map(([t, d]) => (
            <div key={t} className="flex flex-col gap-1.5">
              <dt className="text-title-3 font-semibold text-fg">{t}</dt>
              <dd className="m-0 max-w-[56ch] text-body text-fg-2">{d}</dd>
            </div>
          ))}
        </dl>
        <p className="m-0 mt-10 max-w-[70ch] text-body text-fg-2">Proven means the test catches that bug. It doesn’t mean your code is safe, or that you want the test. Read it before you keep it.</p>
      </Band>

      <Band id="guard" labelledBy="guard-h" className="scroll-mt-16">
        <div className="grid items-start gap-12 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
          <div className="flex flex-col">
            <SectionHead id="guard-h" size="display" eyebrow="Guard" title="Every new incident leaves a test behind." lede="An incident comes in from a GitHub issue, a postmortem or an alert. When its fix merges, a model drafts a test, your git history proves it, and a pull request adds it to your repository." tight />
            <p className="m-0 max-w-[54ch] text-body text-fg-2">From then on it runs on every pull request that touches the same code. If the bug comes back, the check says so before the merge.</p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
              <ButtonLink href="/signin" size="lg">Install on GitHub</ButtonLink>
              <MoreLink href="/docs/quickstart">Set it up</MoreLink>
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <ProofReplay />
            <p className="m-0 text-callout text-fg-3">A sample incident from the demo workspace.</p>
          </div>
        </div>
        <ul className="m-0 mt-16 grid list-none gap-x-10 gap-y-10 border-t border-border p-0 pt-12 sm:grid-cols-2 lg:grid-cols-3">
          {GUARD.map((g) => (
            <li key={g.title} className="flex flex-col gap-1.5">
              <h3 className="m-0 flex items-center gap-2 text-title-3 font-semibold text-fg">{g.title}{g.labs && <span className="inline-flex min-h-5 items-center rounded-full bg-s2 px-2 text-caption font-medium text-fg-2">Labs</span>}</h3>
              <p className="m-0 text-body text-fg-2">{g.body}</p>
            </li>
          ))}
        </ul>
        <div className="mt-10 flex flex-wrap items-center gap-2">
          <Verdict kind="recur" /><Verdict kind="safe" /><Verdict kind="inconclusive" /><Verdict kind="skipped" />
        </div>
      </Band>

      <section aria-labelledby="cta-h" className="border-t border-border-soft bg-s1">
        <Container className="flex flex-col items-start justify-between gap-6 py-20 md:flex-row md:items-center lg:py-28">
          <h2 id="cta-h" className="m-0 max-w-[24ch] text-balance text-title-1 font-semibold text-fg md:text-display-2">Start with the bugs you already know.</h2>
          <div className="flex shrink-0 flex-wrap gap-3"><ButtonLink href="/docs/drill" size="lg">Run the Drill</ButtonLink><ButtonLink href="/bench" size="lg" variant="secondary">See the results</ButtonLink></div>
        </Container>
      </section>
    </>
  );
}
