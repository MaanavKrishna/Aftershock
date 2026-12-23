import { Fragment } from "react";

/** A path or test name that wraps after a slash, dot or underscore, never in the middle of a word unless it has to. */
export function Breakable({ text }: { text: string }) {
  return (
    <span className="font-mono text-caption wrap-anywhere">
      {text.split(/(?<=[/_.])/).map((part, i) => (
        <Fragment key={i}>
          {part}
          <wbr />
        </Fragment>
      ))}
    </span>
  );
}
