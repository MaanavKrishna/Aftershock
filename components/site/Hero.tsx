import type { CSSProperties } from "react";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/Button";
import { CASE } from "./bench";
import { BugTrace } from "./BugTrace";
import { MovingBorder } from "./MovingBorder";
import { C, Container } from "./Section";
import { TryIt } from "./TryIt";

const HEADLINE = [["If", "an", "old", "bug", "came", "back,"], ["would", "your", "tests", "notice?"]];

/** Home hero: the question, the command that answers it, and one real answer drawn below. */
export function Hero() {
  let i = 0;
  return (
    <section aria-labelledby="hero-h" className="relative isolate overflow-hidden">
      <div aria-hidden="true" className="hero-spotlight pointer-events-none absolute inset-x-0 top-0 -z-10 h-[640px]" />
      <Container className="pb-16 pt-12 sm:pt-14 lg:pb-20 lg:pt-16">
        <h1 id="hero-h" className="m-0 text-balance text-display-1 font-semibold text-fg">
          {HEADLINE.map((line, li) => (
            <span key={li} className={`lg:block ${li ? "text-fg-2" : ""}`}>
              {li === 1 && " "}
              {line.map((w, wi) => (
                <span key={w}>
                  <span className="word-reveal" style={{ "--word-delay": `${60 + i++ * 45}ms` } as CSSProperties}>{w}</span>
                  {wi < line.length - 1 && " "}
                </span>
              ))}
            </span>
          ))}
        </h1>
        <div className="mt-7 grid items-start gap-x-16 gap-y-10 lg:grid-cols-2">
          <div className="flex flex-col gap-6">
            <p className="m-0 max-w-[52ch] text-pretty text-lede text-fg-2">
              Aftershock brings your past bugs back into today’s code, one at a time, and shows you what notices. Where nothing does, it gets you a test that is proven to catch that bug.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <MovingBorder>
                <ButtonLink href="/docs" size="lg" className="w-full">Run it on your code</ButtonLink>
              </MovingBorder>
              <ButtonLink href="/bench" size="lg" variant="secondary">See what it found</ButtonLink>
            </div>
            <p className="m-0 text-callout text-fg-3">The Drill needs Docker, and no account or key. Your code stays on your machine. For projects tested with pytest, Vitest or Jest.</p>
          </div>
          <TryIt />
          <div className="min-w-0 border-t border-border-soft pt-8 lg:col-span-2">
            <BugTrace
              tests={CASE.tests}
              fix={CASE.fix}
              repo={CASE.repo}
              caption={<>A real case, from <Link href={`/bench/${CASE.repo}`} className="text-fg-2 underline decoration-border-strong underline-offset-4 hover:text-fg">{CASE.repo}’s drill</Link>: <C>{CASE.symptom.match(/`([^`]+)`/)?.[1]}</C> crashed until April 2025. The tests are counted, the wave is only a drawing.</>}
            />
          </div>
        </div>
      </Container>
    </section>
  );
}
