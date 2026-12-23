import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/Button";
import { Check } from "@/components/ui/icons";
import { Band, Container, PageHero, SectionHead } from "@/components/site/Section";
import { Faq } from "@/components/site/Faq";

export const metadata: Metadata = { title: "Pricing", description: "The command line and plugin are free and open source. The hosted app is free during the beta.", alternates: { canonical: "/pricing" } };

const WAYS: { name: string; price: string; per: string; body: string; cta: [string, string]; main?: boolean; features: string[] }[] = [
  { name: "On your machine", price: "Free", per: "Open source, Apache 2.0", body: "Drill, Close and the local server for coding agents.", cta: ["Run the Drill", "/docs/drill"], main: true, features: ["No account", "Drill, prove and check_change need no key", "Runs in your own Docker", "Claude Code plugin, or any client that starts a local MCP server", "Close uses your own Anthropic key, and Anthropic bills you for it"] },
  { name: "Hosted app", price: "Free", per: "During the beta", body: "Guard: new incidents become tests that run on every pull request.", cta: ["Install on GitHub", "/signin"], features: ["Public and private repositories", "Alerts, notifications and insights", "Checks on your own GitHub Actions, or in our sandbox", "The hosted server for coding agents", "Signed evidence for each incident"] },
  { name: "Self-hosted", price: "Free", per: "Open source, Apache 2.0", body: "The whole app on one machine you control, with Docker Compose.", cta: ["Read the guide", "/docs/self-hosting"], features: ["Your own GitHub App and database", "Runs in your own Docker", "Bring your own model, including a self-hosted one", "Signs evidence with your own key"] },
];

const FAQ: [string, string][] = [
  ["Will the hosted app cost money later?", "It may, and we haven’t set a price. You will get 30 days’ notice before any charge, and you can leave without paying. The command line stays open source."],
  ["What does Close cost to run?", "You pay Anthropic for the tokens it uses with your key. Close tells you roughly how many it needs, and asks before it sends anything. With a coding agent or a test you write yourself, it needs no key."],
  ["Is anything limited in the beta?", "Yes. Time in our sandbox has a monthly limit. When it runs out, a check ends as Inconclusive and says why, or moves to GitHub Actions if the repository already reports from there. Checks on your own GitHub Actions don’t count."],
  ["Can we bring our own model to the hosted app?", "Yes. Claude is the default. You can use your own Anthropic key, Vercel AI Gateway or any OpenAI-compatible endpoint. A model’s output is always a draft until running it proves it."],
  ["What do we keep if we leave?", "Your tests. They are ordinary files in your repository, and they run in your CI without us."],
];

export default function Pricing() {
  return (
    <>
      <PageHero eyebrow="Pricing" title="Free during the beta." lede="The command line is open source and stays that way. The hosted app is free while it is in beta, and there is nothing to pay today." />
      <section aria-label="Ways to use Aftershock">
        <Container className="pb-20 lg:pb-30">
          <div className="grid gap-4 lg:grid-cols-3">
            {WAYS.map((p) => (
              <article key={p.name} className={`flex flex-col gap-6 rounded-stage border bg-s1 p-6 sm:p-7 ${p.main ? "border-border-strong shadow-e2" : "border-border shadow-e1"}`}>
                <div className="flex flex-col gap-1.5">
                  <h2 className="m-0 text-title-2 font-semibold text-fg">{p.name}</h2>
                  <p className="m-0 text-body text-fg-2 lg:min-h-11">{p.body}</p>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-display-2 font-semibold text-fg">{p.price}</span>
                  <span className="text-callout text-fg-3">{p.per}</span>
                </div>
                <ButtonLink href={p.cta[1]} size="lg" variant={p.main ? "primary" : "secondary"}>{p.cta[0]}</ButtonLink>
                <ul className="m-0 flex list-none flex-col gap-3 border-t border-border-soft p-0 pt-6 text-ui text-fg-2">
                  {p.features.map((f) => <li key={f} className="flex gap-2.5"><Check size={16} className="mt-0.5 shrink-0 text-fg-3" />{f}</li>)}
                </ul>
              </article>
            ))}
          </div>
        </Container>
      </section>
      <Band tone="s1" labelledBy="faq-h">
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr]">
          <SectionHead id="faq-h" title="Questions about cost" />
          <Faq items={FAQ} />
        </div>
      </Band>
    </>
  );
}
