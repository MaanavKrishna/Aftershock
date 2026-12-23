import { runMcp } from "./mcp";
import { parseArgs } from "./args";

/** The MCP server on its own, for the Claude Code plugin: no model, no account, nothing else of the command line. */
const a = parseArgs(["mcp", ...process.argv.slice(2)]);
if (a.command === "mcp") {
  runMcp(a).then((code) => process.exit(code), (err) => {
    process.stderr.write(`aftershock: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(2);
  });
}
