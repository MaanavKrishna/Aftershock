import { CopyText } from "@/components/ui/CopyText";

/**
 * What works before the package is on npm. Don't show an `npx aftershock` command until the name is ours there:
 * whoever takes it first could run anything on the machine of someone who follows this page.
 */
export const FROM_CLONE = `git clone https://github.com/MaanavKrishna/Aftershock.git
cd Aftershock && npm install && npm run build:cli
node dist/aftershock.mjs drill --repo ../your-project`;

/** How to run it today. */
export function TryIt({ className = "" }: { className?: string }) {
  return (
    <figure className={`m-0 min-w-0 overflow-hidden rounded-card border border-border bg-s1 text-left shadow-e1 ${className}`}>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
        <span className="text-callout text-fg-2">Run a drill on your own project</span>
        <CopyText text={FROM_CLONE} />
      </figcaption>
      <pre tabIndex={0} aria-label="Commands to run the Drill from a clone" className="m-0 overflow-x-auto px-4 py-4 font-mono text-callout leading-[1.7] text-fg-2"><code>{FROM_CLONE}</code></pre>
    </figure>
  );
}
