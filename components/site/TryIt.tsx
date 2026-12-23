import { CopyText } from "@/components/ui/CopyText";

/** What works before the package is on npm. The copy button copies this, never a command that would fail. */
export const FROM_CLONE = `git clone https://github.com/MaanavKrishna/Aftershock.git
cd Aftershock && npm install && npm run build:cli
node dist/aftershock.mjs drill --repo ../your-project`;

/** The command to try, and how to run it today. */
export function TryIt({ className = "" }: { className?: string }) {
  return (
    <figure className={`m-0 min-w-0 overflow-hidden rounded-card border border-border bg-s1 text-left shadow-e1 ${className}`}>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
        <span className="font-mono text-ui text-fg"><span aria-hidden="true" className="select-none text-fg-3">$ </span>npx aftershock drill</span>
        <span className="text-callout text-fg-3">Not on npm yet</span>
      </figcaption>
      <div className="flex items-center justify-between gap-3 px-4 pt-3">
        <span className="text-callout text-fg-2">Until then, run it from a clone:</span>
        <CopyText text={FROM_CLONE} />
      </div>
      <pre tabIndex={0} aria-label="Commands to run the Drill from a clone" className="m-0 overflow-x-auto px-4 pb-4 pt-2 font-mono text-callout leading-[1.7] text-fg-2"><code>{FROM_CLONE}</code></pre>
    </figure>
  );
}
