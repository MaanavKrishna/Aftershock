import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/Button";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { Verdict } from "@/components/ui/Verdict";
import { ArrowRight } from "@/components/ui/icons";
import { BENCH, CASE, n } from "@/components/site/bench";
import { CheckChange } from "@/components/site/CheckChange";
import { Faq } from "@/components/site/Faq";
import { FixChart } from "@/components/site/FixChart";
import { Hero } from "@/components/site/Hero";
import { Runs } from "@/components/site/Runs";
import { Band, C, Container, MoreLink, SectionHead } from "@/components/site/Section";
import { TryIt } from "@/components/site/TryIt";

export const metadata: Metadata = { alternates: { canonical: "/" } };

const BUG = `      "post_load",
+     "pprint",
      "pre_dump",`;

const PARTS: { name: string; cmd: string; body: React.ReactNode; needs: string; href: string }[] = [
  { name: "Drill", cmd: "aftershock drill", body: "Finds the bug fixes in your git history, undoes each one in a copy of today’s code, and runs your tests and type checker. You see which bugs would come back without anyone noticing.", needs: "Docker. No account, no key.", href: "/product#drill" },
  { name: "Close", cmd: "aftershock close", body: "Picks the gaps that matter and writes the missing test for each. A test is kept only if it fails 3 of 3 times with the bug back, and passes 3 of 3 on today’s code.", needs: "Docker and an Anthropic key, or your own coding agent.", href: "/product#close" },
  { name: "Guard", cmd: "the GitHub App", body: "Does the same for new incidents. A production bug and its fix become a proven test that runs on every pull request and again each night. It can be proven again each week.", needs: "A free account.", href: "/product#guard" },
];

const FAQ: [string, string][] = [
  ["Will it tell me my code is safe?", "No. The Drill only covers bugs you have already found once, and it gives counts, not a score. Expect few bugs to be caught by other tests: every one of them once slipped past the tests you had."],
  ["What leaves my machine?", "For the Drill, nothing about your code. It runs in Docker, and the network is cut once your project is installed. Close sends the fix, the files it changed and the nearest tests to Claude, and asks you first."],
  ["Does a model decide whether a test is good?", "No. A model picks which gaps are worth a test and writes the draft. Running the test decides whether it is kept."],
  ["Which projects can it run?", "The Drill and Close work with pytest, Vitest and Jest. The GitHub App also has Go, JUnit, RSpec and Playwright in Labs."],
  ["What does it cost?", "The command line is open source under Apache 2.0. The hosted app is free during the beta."],
];

export default function Home() {
  const jsonLd = [
    { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Aftershock", applicationCategory: "DeveloperApplication", operatingSystem: "Linux, macOS, Web", description: "Finds the old bugs that could come back without anyone noticing, and gets a proven test for each.", offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } },
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />

      <Hero />

      <Band id="case" tone="s1" labelledBy="case-h">
        <SectionHead id="case-h" size="display" title={<><span className="sm:block">One word broke it.</span> One small test holds it.</>} lede={<>All of this happened. The Drill undid the fix in {CASE.repo}, and Close wrote the test.</>} />
        <div className="grid gap-4 lg:grid-cols-[1fr_1.35fr]">
          <div className="flex min-w-0 flex-col gap-4">
            <h3 className="m-0 text-title-3 font-semibold text-fg">The bug, brought back</h3>
            <CodeBlock file="src/marshmallow/__init__.py" code={BUG} mark={[2]} copy={false} />
            <p className="m-0 max-w-[48ch] text-body text-fg-2">
              <C>__all__</C> names something the package doesn’t have, so every <C>from marshmallow import *</C> stops with an AttributeError. {n(CASE.tests)} tests ran, and none of them tried it.
            </p>
            <MoreLink href={CASE.url}>The original fix on GitHub</MoreLink>
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <h3 className="m-0 text-title-3 font-semibold text-fg">The test it was missing</h3>
            <CodeBlock file={CASE.path} code={CASE.code} copy={false} />
            <dl className="m-0 overflow-hidden rounded-card border border-border bg-canvas">
              {([["fail", "With the bug back", "fails 3 of 3"], ["pass", "On today’s code", "passes 3 of 3"]] as const).map(([kind, k, v]) => (
                <div key={k} className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border-soft px-4 py-2 first:border-t-0">
                  <dt className="w-32 text-callout text-fg-3">{k}</dt>
                  <dd className="m-0 flex items-center gap-3 text-ui text-fg"><Runs kind={kind} />{v}</dd>
                </div>
              ))}
              <div className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border-soft px-4 py-2">
                <dt className="w-32 text-callout text-fg-3">So it is kept</dt>
                <dd className="m-0"><Verdict kind="proven" size="sm" /></dd>
              </div>
            </dl>
            <p className="m-0 text-callout text-fg-3">Claude Haiku 5.5 wrote it on the first try. The six runs are why it was kept.</p>
          </div>
        </div>
      </Band>

      <Band id="parts" labelledBy="parts-h">
        <SectionHead id="parts-h" size="display" title={<><span className="sm:block">Find the gap. Close it.</span> Guard the next one.</>} />
        <ul className="m-0 flex list-none flex-col border-b border-border p-0">
          {PARTS.map((p) => (
            <li key={p.name} className="border-t border-border">
              <Link href={p.href} className="group grid gap-x-10 gap-y-3 py-8 no-underline md:grid-cols-[12rem_1fr_14rem_1.25rem] md:items-start">
                <span className="flex flex-col gap-1">
                  <span className="text-title-1 font-semibold text-fg">{p.name}</span>
                  <span className="font-mono text-callout text-fg-3">{p.cmd}</span>
                </span>
                <span className="max-w-[58ch] text-lede text-fg-2">{p.body}</span>
                <span className="text-callout text-fg-2 md:pt-1.5"><span className="text-fg-3">Needs </span>{p.needs}</span>
                <ArrowRight size={18} className="hidden text-fg-3 transition-transform duration-150 ease-fl group-hover:translate-x-0.5 group-hover:text-fg md:mt-1.5 md:block" />
              </Link>
            </li>
          ))}
        </ul>
      </Band>

      <Band id="results" tone="s1" labelledBy="results-h">
        <SectionHead id="results-h" size="display" title={<>We undid {BENCH.undone} old fixes in public projects.</>} lede={<>Of {BENCH.projects} projects, {BENCH.ran} ran. Something noticed {BENCH.noticed} of the bugs, and for {BENCH.ownTest} of those it was only the test written for that very bug. Half of the places went to fixes that came with a test, so this isn’t a rate for all bugs.</>} />
        <FixChart />
        <div className="mt-12 grid gap-10 md:grid-cols-2 lg:gap-16">
          <div className="flex flex-col gap-3">
            <h3 className="m-0 text-title-2 font-semibold text-fg">What Close did with the silent ones</h3>
            <p className="m-0 max-w-[58ch] text-body text-fg-2">
              It was given {BENCH.tried} of the {BENCH.nothing}. It judged {BENCH.skipped} not worth a test and wrote one for the other {BENCH.worth}. All {BENCH.proved} were proven. With {BENCH.byHand} found by hand, that is {BENCH.gaps} real gaps in {BENCH.gapProjects} projects.
            </p>
          </div>
          <div className="flex flex-col gap-3">
            <h3 className="m-0 text-title-2 font-semibold text-fg">What didn’t go our way</h3>
            <p className="m-0 max-w-[58ch] text-body text-fg-2">
              Only {BENCH.appsWithGap} of the {BENCH.apps} applications had a gap worth fixing, and we wanted 5. It wasn’t a blind test either: these projects are where we found and fixed faults in the Drill itself. The judges were AI models, not people.
            </p>
          </div>
        </div>
        <div className="mt-8"><MoreLink href="/bench">Every project, every gap, and how to run it again</MoreLink></div>
      </Band>

      <Band id="agents" labelledBy="agents-h">
        <div className="grid items-start gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
          <div className="flex min-w-0 flex-col">
            <SectionHead id="agents-h" size="display" title="Your coding agent never saw that bug." lede={<>So a tidy-up can quietly undo a fix. <C>check_change</C> tells the agent which lines a past fix put there. It only reads git, and takes about a second.</>} tight />
            <div className="flex flex-col gap-3">
              <p className="m-0 text-body font-medium text-fg">In Claude Code</p>
              <CodeBlock file="terminal" code={`claude plugin marketplace add MaanavKrishna/Aftershock
claude plugin install aftershock@aftershock`} />
              <p className="m-0 max-w-[52ch] text-body text-fg-2">
                Then <C>/aftershock:drill</C> finds the gaps and <C>/aftershock:close</C> has your agent write the tests, while Aftershock proves them. No account and no extra key.
              </p>
              <MoreLink href="/agents">Other agents and the team server</MoreLink>
            </div>
          </div>
          <CheckChange />
        </div>
      </Band>

      <Band id="guard" tone="s1" labelledBy="guard-h">
        <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
          <div className="flex flex-col">
            <SectionHead id="guard-h" size="display" title="The next incident gets a test too." lede="Install the GitHub App, and a production incident becomes a test as soon as its fix merges. The test must fail on the commit before the fix and pass on the fix. Then it runs on every pull request that touches the same code." tight />
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <ButtonLink href="/signin" size="lg">Install on GitHub</ButtonLink>
              <MoreLink href="/product#guard">How Guard works</MoreLink>
            </div>
          </div>
          <figure className="m-0 min-w-0">
            <div className="overflow-hidden rounded-stage border border-border bg-canvas shadow-e2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft px-5 py-4">
                <span className="text-ui font-semibold text-fg">#214 refactor payments</span>
                <Verdict kind="recur" />
              </div>
              <div className="flex flex-col gap-2 px-5 py-5">
                <span className="text-title-3 font-semibold text-fg">INC-12 would ship again</span>
                <span className="text-body text-fg-2">Payment retry charged a customer twice.</span>
                <span className="mt-2 flex flex-wrap items-center gap-3 text-callout text-fg-2"><Runs kind="fail" />failed 3 of 3 on this pull request</span>
                <span className="break-all font-mono text-callout text-fg-3">tests/aftershock/test_inc_12_payment_retry.py</span>
              </div>
            </div>
            <figcaption className="mt-3 text-callout text-fg-3">An illustration, from the demo workspace.</figcaption>
          </figure>
        </div>
      </Band>

      <Band id="faq" labelledBy="faq-h">
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr]">
          <SectionHead id="faq-h" size="display" title="Before you run it" />
          <Faq items={FAQ} />
        </div>
      </Band>

      <section aria-labelledby="cta-h" className="border-t border-border-soft bg-s1">
        <Container className="grid items-center gap-10 py-20 lg:grid-cols-2 lg:gap-16 lg:py-30">
          <div className="flex flex-col gap-4">
            <h2 id="cta-h" className="m-0 text-balance text-display-2 font-semibold text-fg">See which of your old bugs would come back quietly.</h2>
            <p className="m-0 max-w-[48ch] text-lede text-fg-2">You need Docker and a full clone of a project that tests with pytest, Vitest or Jest.</p>
            <MoreLink href="/docs">What you need, and how long it takes</MoreLink>
          </div>
          <TryIt className="bg-canvas" />
        </Container>
      </section>
    </>
  );
}
