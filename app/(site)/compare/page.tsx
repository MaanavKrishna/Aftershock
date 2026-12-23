import type { Metadata } from "next";
import Link from "next/link";
import { Band, C, MoreLink, PageHero, SectionHead } from "@/components/site/Section";
import { SOURCES, SOURCE_IDS } from "@/lib/integrations/sources";

export const metadata: Metadata = { title: "Compare", description: "What Aftershock does that your tests, coverage, review bots and incident tools don’t, and when to use those instead.", alternates: { canonical: "/compare" } };

const QUESTIONS: [tool: string, question: string, ours?: boolean][] = [
  ["Your test suite", "Does the code do what we tested?"],
  ["Code coverage", "Which lines ran while the tests did?"],
  ["Mutation testing", "Would the tests notice a small made-up change?"],
  ["AI test generators", "What tests could this code have?"],
  ["Code review, by people or bots", "Does this change look right?"],
  ["Error monitoring", "What is breaking in production?"],
  ["Incident tools", "Who is dealing with it, and what did we learn?"],
  ["Aftershock", "If a bug we already fixed came back, would anything notice?", true],
];

const KINDS: { title: string; differs: string; together: string }[] = [
  { title: "Coverage and mutation testing", differs: "Aftershock uses real bugs from your history instead of made-up ones. It only looks at bugs you have had, so it says nothing about the rest of your code.", together: "Use coverage to find code with no tests at all. Use the Drill to find old bugs with no guard." },
  { title: "AI test generators", differs: "Aftershock starts from a bug that really happened, and keeps a test only when it fails with that bug and passes without it, three times each. It writes one test per gap, not a suite.", together: "Generate tests with whatever you like. aftershock prove tells you if one catches a given bug." },
  { title: "Code review bots", differs: "A review is an opinion about a change. Aftershock’s answer comes from running tests, so it can’t comment on design, naming or bugs nobody has seen before.", together: "Let reviews look for new problems, and Aftershock for old ones. The Drill can also show your review bot past bugs, to see what it notices." },
  { title: "Error monitoring and incident tools", differs: "Aftershock doesn’t detect errors, page anyone or run a response. It starts when the fix merges, and turns the incident into a test.", together: "Connect them as alert sources. Incidents open in Aftershock and wait for their fix." },
];

const NOT: string[] = [
  "Your tests don’t use pytest, Vitest or Jest, and you want the Drill. It can’t run them yet.",
  "Your tests need live services. Runs have no network.",
  "Your project is young, or its history was squashed away. There are few old bugs to bring back.",
  "You want a number for how good your tests are. The Drill gives counts and refuses to turn them into a score.",
];

export default function Compare() {
  return (
    <>
      <PageHero eyebrow="Compare" title="The question your other tools don’t ask." lede={<>
        <p className="m-0">Most teams will use Aftershock beside these tools, not instead of them. We found no other tool that does all of this: bring your real past bugs back, show what notices, and prove a test for each gap.</p>
        <p className="m-0 mt-4 text-callout text-fg-3">Know one, or see something wrong here? <a className="text-signal" href="https://github.com/MaanavKrishna/Aftershock/issues" rel="noopener">Tell us on GitHub</a>.</p>
      </>} />
      <Band tone="s1" labelledBy="q-h">
        <SectionHead id="q-h" title="What each tool answers" />
        <dl className="m-0 flex flex-col">
          {QUESTIONS.map(([tool, q, ours]) => (
            <div key={tool} className={`grid gap-x-10 gap-y-1 border-t py-5 md:grid-cols-[18rem_1fr] md:items-baseline ${ours ? "border-fg" : "border-border-soft"}`}>
              <dt className={`text-body ${ours ? "font-semibold text-fg" : "text-fg-2"}`}>{tool}</dt>
              <dd className={`m-0 text-title-2 ${ours ? "font-semibold text-fg" : "text-fg-2"}`}>{q}</dd>
            </div>
          ))}
        </dl>
      </Band>
      <Band labelledBy="kinds-h">
        <SectionHead id="kinds-h" title="Side by side" />
        <div className="flex flex-col">
          {KINDS.map((k) => (
            <article key={k.title} className="grid gap-x-10 gap-y-5 border-t border-border py-8 lg:grid-cols-[18rem_1fr_1fr]">
              <h3 className="m-0 text-title-3 font-semibold text-fg">{k.title}</h3>
              {[["What’s different", k.differs], ["Together", k.together]].map(([t, d]) => (
                <div key={t} className="flex flex-col gap-1.5">
                  <p className="m-0 text-callout font-medium text-fg-3">{t}</p>
                  <p className="m-0 max-w-[52ch] text-body text-fg-2">{d.split("aftershock prove").flatMap((p, i) => (i ? [<C key={i}>aftershock prove</C>, p] : [p]))}</p>
                </div>
              ))}
            </article>
          ))}
        </div>
        <p className="m-0 border-t border-border pt-6 text-callout text-fg-3">
          Alert sources you can connect: {SOURCE_IDS.map((id) => SOURCES[id].label).join(", ")}. See <Link href="/connect" className="text-signal">integrations</Link>.
        </p>
      </Band>
      <Band tone="s1" labelledBy="not-h">
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <SectionHead id="not-h" title="When it isn’t for you" />
          <ul className="m-0 flex list-none flex-col p-0">
            {NOT.map((t) => <li key={t} className="border-t border-border-soft py-5 text-lede text-fg-2">{t}</li>)}
          </ul>
        </div>
        <div className="mt-4"><MoreLink href="/bench">What it found, and what it didn’t</MoreLink></div>
      </Band>
    </>
  );
}
