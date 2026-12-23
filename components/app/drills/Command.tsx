import { CopyText } from "@/components/ui/CopyText";

/** One command, ready to copy. A long one wraps, so that no part of it is hidden. */
export function Command({ text, label = "Copy" }: { text: string; label?: string }) {
  return (
    <div className="flex min-w-0 max-w-full items-center gap-2 rounded-control border border-border bg-sunken py-1 pl-3 pr-1">
      <code className="min-w-0 flex-1 py-1 font-mono wrap-anywhere text-callout text-fg">
        {text}
      </code>
      <CopyText text={text} label={label} />
    </div>
  );
}
