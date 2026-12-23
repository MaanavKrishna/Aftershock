import { GET_CLI } from "@/lib/cliDownload";
import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/Button";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { CheckChange } from "@/components/site/CheckChange";
import { Band, C, MoreLink, PageHero, SectionHead } from "@/components/site/Section";

export const metadata: Metadata = { title: "Coding agents", description: "A Claude Code plugin and a local MCP server that know the bugs your repository already fixed. No account and no model key. A hosted server knows your team’s incidents.", alternates: { canonical: "/agents" } };

const PLUGIN = `claude plugin marketplace add MaanavKrishna/Aftershock
claude plugin install aftershock@aftershock`;

const LOCAL = `{ "mcpServers": { "aftershock": {
  "command": "node",
  "args": ["/home/you/aftershock.mjs",
           "mcp", "--repo", "."] } } }`;

const TOOLS: [name: string, local: string, hosted: string][] = [
  ["check_change", "Which of the lines you edited were put there by a past bug fix", "Which past incidents have tests that cover the files you changed"],
  ["search_incidents", "Past bug fixes, by words or file. Can list only the gaps the last drill found", "Your team’s incidents, by words, file or status"],
  ["get_incident", "What one fix changed and why, and what a missing test for it needs", "What happened, the fix, its test and where the bug began"],
  ["start_run", "Run a drill, or prove a test you wrote", "Run a pull request’s check again, with a write token"],
  ["get_run", "Progress or the result", "How a check is going, test by test"],
  ["stop_run", "Ends a run and removes its containers", "Not needed: a check ends by itself"],
];

const HOSTED: [string, string, string][] = [
  ["Claude Code", "terminal", `claude mcp add --transport http aftershock \\
  https://aftershock-mk.vercel.app/api/mcp \\
  --header "Authorization: Bearer as_live_..."`],
  ["Cursor", ".cursor/mcp.json", `{ "mcpServers": { "aftershock": {
  "url": "https://aftershock-mk.vercel.app/api/mcp",
  "headers": {
    "Authorization": "Bearer as_live_..." } } } }`],
  ["VS Code and Copilot", ".vscode/mcp.json", `{ "servers": { "aftershock": {
    "type": "http",
    "url": "https://aftershock-mk.vercel.app/api/mcp",
    "headers": { "Authorization":
      "Bearer \${input:aftershock-token}" } } },
  "inputs": [{ "id": "aftershock-token",
    "type": "promptString", "password": true,
    "description": "Aftershock API token" }] }`],
];

export default function Agents() {
  return (
    <>
      <PageHero eyebrow="Coding agents" title={<><span className="sm:block">Your agent writes the test.</span> Aftershock proves it.</>} lede="Agents edit old fixes without knowing the bug behind them. A local server tells them, finds the gaps, and proves the tests they write. No account and no model key.">
        <div className="flex flex-wrap gap-3">
          <ButtonLink href="#plugin" size="lg">Set it up</ButtonLink>
          <ButtonLink href="/docs/agents" size="lg" variant="secondary">Agent docs</ButtonLink>
        </div>
      </PageHero>

      <Band tone="s1" labelledBy="check-h">
        <div className="grid items-start gap-12 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
          <div>
            <SectionHead id="check-h" size="display" title="It speaks up when an edit undoes a fix." lede={<><C>check_change</C> looks at your uncommitted changes and your branch, and names the past bug fixes whose lines you touched. It reads git only and takes about a second.</>} tight />
            <p className="m-0 max-w-[54ch] text-body text-fg-2">When it finds nothing, it says that this doesn’t mean the change is safe. It only means that no line of a known fix was touched.</p>
            <p className="m-0 mt-4 max-w-[54ch] text-body text-fg-2">Your agent has to ask. We tried an automatic reminder in a small trial of five agents. None of them brought the bug back, so it helped nobody, and we took it out.</p>
          </div>
          <CheckChange />
        </div>
      </Band>

      <Band id="plugin" labelledBy="plugin-h" className="scroll-mt-16">
        <div className="grid items-start gap-12 lg:grid-cols-2 lg:gap-16">
          <div className="flex min-w-0 flex-col">
            <SectionHead id="plugin-h" size="display" title="In Claude Code, two commands." tight />
            <CodeBlock file="terminal" code={PLUGIN} />
          </div>
          <div className="lg:pt-2">
          <dl className="m-0 flex flex-col">
            {([["/aftershock:drill", "Brings back past bugs one at a time, and says which ones no test would notice."], ["/aftershock:close", "Your agent writes the missing test for each gap that matters. It keeps a test only when Aftershock has proven it, and leaves the commit to you."]]).map(([k, v]) => (
              <div key={k} className="flex flex-col gap-1.5 border-t border-border-soft py-6">
                <dt className="font-mono text-title-3 text-fg">{k}</dt>
                <dd className="m-0 max-w-[54ch] text-body text-fg-2">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="m-0 border-t border-border-soft pt-6 text-callout text-fg-3">The plugin starts the local server for you. Runs need Docker.</p>
          </div>
        </div>
      </Band>

      <Band tone="s1" labelledBy="other-h">
        <div className="grid items-start gap-12 lg:grid-cols-2 lg:gap-16">
          <div className="min-w-0">
            <SectionHead id="other-h" title="In any other agent" lede="Any client that can start a local MCP server can use it. The command line is one file, so download it once:" tight />
            <CodeBlock file="terminal" code={GET_CLI} />
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <p className="m-0 text-body text-fg-2">Then point your client at it, with the full path:</p>
            <CodeBlock file="MCP settings" code={LOCAL} />
            <p className="m-0 text-callout text-fg-3">It may be started in any folder of the repository. In a monorepo it works on the package it starts in, or the one you name with <C>--dir</C>.</p>
          </div>
        </div>
      </Band>

      <Band labelledBy="tools-h">
        <SectionHead id="tools-h" title="Two servers that work the same way" lede="The local one knows the bugs in your git history. The hosted one knows your team’s production incidents. Use either, or both." />
        <div className="relative overflow-x-auto rounded-card border border-border bg-s1" tabIndex={0} role="region" aria-label="Tools of the local and the hosted server">
          <table className="w-full min-w-[720px] border-collapse text-left text-ui">
            <thead>
              <tr className="border-b border-border text-callout text-fg-3">
                <th scope="col" className="px-5 py-3 font-medium">Tool</th>
                <th scope="col" className="px-5 py-3 font-medium">Local: no account, no key</th>
                <th scope="col" className="px-5 py-3 font-medium">Hosted: an API token</th>
              </tr>
            </thead>
            <tbody>
              {TOOLS.map(([t, l, h]) => (
                <tr key={t} className="border-t border-border-soft align-top first:border-t-0">
                  <th scope="row" className="px-5 py-4 font-mono font-normal text-fg">{t}</th>
                  <td className="px-5 py-4 text-fg-2">{l}</td>
                  <td className="px-5 py-4 text-fg-2">{h}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="m-0 mt-5 max-w-[76ch] text-callout text-fg-3">The local server never writes to your working copy. It runs your code only in Docker, with no network once it is installed. Both servers mark text from commits and incidents as information, not instructions.</p>
      </Band>

      <Band id="hosted" tone="s1" labelledBy="hosted-h" className="scroll-mt-16">
        <SectionHead id="hosted-h" title="Add your team’s incidents" lede="Create a read only token in Settings → API tokens, then add the hosted server to your tool. A read only token can look things up but never start anything." />
        <div className="flex flex-col gap-8">
          {HOSTED.map(([name, file, code]) => (
            <div key={name} className="grid min-w-0 gap-3 border-t border-border-soft pt-6 lg:grid-cols-[16rem_1fr] lg:gap-10">
              <h3 className="m-0 text-title-3 font-semibold text-fg">{name}</h3>
              <CodeBlock code={code} file={file} />
            </div>
          ))}
        </div>
      </Band>

      <Band labelledBy="lessons-h">
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <div className="flex flex-col">
            <SectionHead id="lessons-h" title="Or keep the lessons in AGENTS.md" lede="Most agents read this file before they start. One click in the hosted app opens a pull request that writes your proven lessons into a marked section. The rest of the file stays yours." tight />
            <MoreLink href="/docs/agents">How the sync works</MoreLink>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <CodeBlock file="AGENTS.md" copy={false} code={`<!-- aftershock:lessons:start -->
## Lessons from production (Aftershock)
### INC-3 · app/cart.py
Cart totals overflow on large orders.
Expected: totals use Decimal and never lose cents
Test: tests/aftershock/test_inc_3.py
<!-- aftershock:lessons:end -->`} />
            <p className="m-0 text-callout text-fg-3">An example entry.</p>
          </div>
        </div>
      </Band>
    </>
  );
}
