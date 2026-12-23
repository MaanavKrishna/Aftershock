import { parseArgs } from "./args";
import { runMcp } from "./mcp";

/** The MCP server on its own, for the Claude Code plugin: no model, no account, nothing else of the command line. */
async function main(argv: string[]): Promise<number> {
  const a = parseArgs(["mcp", ...argv]);
  return a.command === "mcp" ? runMcp(a) : 2;
}

main(process.argv.slice(2)).then((code) => process.exit(code), (err) => {
  process.stderr.write(`aftershock: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
});
