/** What a command or a tool printed, wrapped to the space there is. `mark` highlights lines by number. */
export function Output({ title, prompt = "$", lines, mark = [] }: { title: string; prompt?: string; lines: string[]; mark?: number[] }) {
  return (
    <figure className="m-0 overflow-hidden rounded-card border border-border bg-sunken">
      <figcaption className="flex min-h-11 items-center border-b border-border px-4 font-mono text-callout text-fg"><span aria-hidden="true" className="select-none pr-2 text-fg-3">{prompt}</span>{title}</figcaption>
      <div className="flex flex-col py-3 font-mono text-callout leading-[1.7] text-fg-2">
        {lines.map((l, i) => <p key={i} className={`m-0 whitespace-pre-wrap break-words px-4 py-0.5 ${mark.includes(i + 1) ? "bg-signal-soft text-fg" : ""}`}>{l}</p>)}
      </div>
    </figure>
  );
}
