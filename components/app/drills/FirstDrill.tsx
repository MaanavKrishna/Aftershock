import { Command } from "./Command";

const REPO = "https://github.com/MaanavKrishna/Aftershock";

/** The two commands for a first drill. `url`: this server, so that the second one can be pasted as it is. */
export function FirstDrill({ url }: { url: string }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-4 p-0 text-left">
      <li className="flex min-w-0 flex-col gap-1.5">
        <span className="text-callout text-fg-2">
          1. In a clone of{" "}
          <a href={REPO} rel="noopener" className="font-medium text-signal underline underline-offset-2">
            Aftershock
          </a>
          , install the command line. It isn’t on npm yet.
        </span>
        <Command text="npm ci && npm run build:cli && npm link" />
      </li>
      <li className="flex min-w-0 flex-col gap-1.5">
        <span className="text-callout text-fg-2">
          2. In your own repository, run the drill with a token that can write, from{" "}
          <a href="/settings?tab=tokens" target="_blank" className="font-medium text-signal underline underline-offset-2">
            API tokens<span className="sr-only"> (opens a new tab)</span>
          </a>
          .
        </span>
        <Command text={`AFTERSHOCK_URL=${url} AFTERSHOCK_TOKEN=as_live_… aftershock drill --upload`} />
      </li>
    </ol>
  );
}
