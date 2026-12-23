import { CopyText } from "@/components/ui/CopyText";
import { FIRST_DRILL } from "@/lib/cliDownload";
import { VERSION } from "@/lib/version";

const link = "inline-flex min-h-6 items-center text-fg-2 underline decoration-border-strong underline-offset-4 hover:text-fg";

/** How to run it today, in one download. */
export function TryIt({ className = "" }: { className?: string }) {
  return (
    <figure className={`m-0 min-w-0 overflow-hidden rounded-card border border-border bg-s1 text-left shadow-e1 ${className}`}>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
        <span className="text-callout text-fg-2">Run a drill on your own project</span>
        <CopyText text={FIRST_DRILL} />
      </figcaption>
      <pre tabIndex={0} aria-label="Commands to run a drill" className="m-0 whitespace-pre-wrap px-4 py-4 font-mono text-callout leading-[1.7] text-fg-2 [overflow-wrap:anywhere]"><code>{FIRST_DRILL}</code></pre>
      <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 border-t border-border-soft px-4 py-2.5 text-caption text-fg-3">
        <span className="inline-flex min-h-6 items-center">One file, version {VERSION}</span>
        <a href="/aftershock.mjs.sha256" className={link}>Checksum</a>
        <a href={`https://github.com/MaanavKrishna/Aftershock/blob/v${VERSION}/cli/aftershock.ts`} rel="noopener" className={link}>Source</a>
      </p>
    </figure>
  );
}
