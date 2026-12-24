import { GET_CLI } from "@/lib/cliDownload";
import { Command } from "./Command";

/** Measured on 20 public projects (bench/). */
export const DRILL_TIME = "It takes 1 to 30 minutes, depending on your project. Add --minutes 10 to start no new bug after ten.";

/** The two commands for a first drill. `url`: this server, so that the second one can be pasted as it is. */
export function FirstDrill({ url }: { url: string }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-4 p-0 text-left">
      <li className="flex min-w-0 flex-col gap-1.5">
        <span className="text-callout text-fg-2">
          1. Download the command line. It is one file, and needs Docker and Node.js 20.{" "}
          <a href="/docs" target="_blank" className="font-medium text-signal underline underline-offset-2">
            First drill guide<span className="sr-only"> (opens a new tab)</span>
          </a>
        </span>
        <Command text={GET_CLI} />
      </li>
      <li className="flex min-w-0 flex-col gap-1.5">
        <span className="text-callout text-fg-2">
          2. In your own repository, run the drill with a token that can write, from{" "}
          <a href="/settings?tab=tokens" target="_blank" className="font-medium text-signal underline underline-offset-2">
            API tokens<span className="sr-only"> (opens a new tab)</span>
          </a>
          .
        </span>
        <Command text={`AFTERSHOCK_URL=${url} AFTERSHOCK_TOKEN=as_live_… node ~/aftershock.mjs drill --upload`} />
      </li>
    </ol>
  );
}
