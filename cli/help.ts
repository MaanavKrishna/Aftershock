import { VERSION } from "@/lib/version";

const DOCS = "https://aftershock-mk.vercel.app/docs";
const WHERE = `  --repo <path>        The repository. Default: this folder
  --dir <folder>       One folder of a monorepo
  --framework <name>   pytest, vitest or jest. Worked out when left out
  --install <command>  How to install the project. Worked out when left out`;

const COMMANDS: Record<string, { what: string; usage: string; options: string }> = {
  drill: {
    what: "Bring your old bugs back one at a time, and see what notices",
    usage: "aftershock drill [options]",
    options: `${WHERE}
  --limit <n>          How many past fixes to undo. Default: 30
  --minutes <n>        Start no new one after this long
  --parallel <n>       How many at once
  --commits <n>        How far back to look. Default: 2000
  --head <commit>      The commit to test. Default: HEAD
  --trace              Also find the change that introduced each bug
  --reviewer <name>    Also show those changes to an AI reviewer: claude, or your own command
  --reviews <n>        How many changes to show it
  --json <file>        Save the report, for close --from
  --upload             Send the result to your Aftershock workspace, never your code
  --from <report>      With --upload: send a saved report
  --yes                Don't ask before sending anything to a model`,
  },
  close: {
    what: "Write the missing test for each gap, and keep only proven ones",
    usage: "aftershock close --from report.json\n       aftershock close --fix <commit>",
    options: `${WHERE}
  --from <report>      Every gap of a saved drill
  --fix <commit>       One past fix
  --limit <n>          How many gaps to try. Default: 10
  --runs <n>           How often each test must fail and pass. Default: 3
  --upload             Record the result in your Aftershock workspace
  --yes                Don't ask before sending code to the model

Needs ANTHROPIC_API_KEY.`,
  },
  prove: {
    what: "Prove a test you wrote",
    usage: "aftershock prove --today --fix <commit> --test <file>\n       aftershock prove --fix <commit> --test <file>",
    options: `${WHERE}
  --today              On today's code, with the fix undone. Without it: on the commit before the fix, and on the fix
  --fix <commit>       The fix
  --test <file>        The test
  --runs <n>           How often it must fail and pass. Default: 3`,
  },
  check: {
    what: "Run your memory tests on a commit, as the GitHub Action does",
    usage: "aftershock check [options]",
    options: `${WHERE}
  --head <commit>      The commit to check. Default: HEAD
  --tests <folder>     Where the memory tests are
  --runs <n>           Default: 3
  --in-place           Run here instead of in Docker
  --pr <n>, --report   Report to Aftershock, with AFTERSHOCK_URL and AFTERSHOCK_TOKEN`,
  },
  verify: { what: "Start time travel for an incident in the hosted app", usage: "aftershock verify <incident number>", options: "Needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN." },
  mcp: { what: "Start the server for coding agents", usage: "aftershock mcp [options]", options: WHERE },
};

export function helpFor(command?: string): string {
  const c = command ? COMMANDS[command] : undefined;
  if (c) return `${c.what}.\n\nUsage: ${c.usage}\n\n${c.options}\n`;
  return `Aftershock ${VERSION}: find the old bugs that could come back without anyone noticing, and get a proven test for each.

Usage: aftershock <command> [options]

${Object.entries(COMMANDS).map(([k, v]) => `  ${k.padEnd(8)} ${v.what}`).join("\n")}

Start with: aftershock drill
Options of a command: aftershock <command> --help
Docs: ${DOCS}
`;
}
