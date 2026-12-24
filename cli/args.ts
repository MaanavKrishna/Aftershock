import type { PrVerdict } from "@/lib/domain/verdict";
import { aggregatePr } from "@/lib/domain/verdict";

import { FRAMEWORK_IDS, isFramework, type Framework } from "@/lib/runner/frameworks";

export type { Framework };
export type Args =
  | { command: "prove"; today: boolean; dir?: string; fix: string; test: string; repo: string; framework?: Framework; install?: string; runs: number }
  | { command: "check"; head: string; repo: string; tests: string; framework?: Framework; install?: string; runs: number; inPlace: boolean; pr?: number; report: boolean }
  | { command: "verify"; incident: number }
  | { command: "drill"; repo: string; head: string; dir?: string; framework?: Framework; install?: string; limit: number; commits?: number; parallel?: number; minutes?: number; trace: boolean; reviewer?: string; reviews: number; yes: boolean; json?: string; upload: boolean; /** A saved report to upload, instead of running a drill. */ from?: string }
  | { command: "close"; repo: string; dir?: string; framework?: Framework; install?: string; from?: string; fix?: string; limit: number; runs: number; yes: boolean; upload: boolean }
  | { command: "mcp"; repo: string; dir?: string; framework?: Framework; install?: string };

export const FLAGS: Record<string, string[]> = {
  prove: ["--today", "--dir", "--fix", "--test", "--repo", "--framework", "--install", "--runs"],
  check: ["--head", "--repo", "--tests", "--framework", "--install", "--runs", "--in-place", "--pr", "--report"],
  verify: [],
  drill: ["--repo", "--head", "--dir", "--framework", "--install", "--limit", "--commits", "--parallel", "--minutes", "--trace", "--reviewer", "--reviews", "--yes", "--json", "--upload", "--from"],
  mcp: ["--repo", "--dir", "--framework", "--install"],
  close: ["--from", "--fix", "--repo", "--dir", "--framework", "--install", "--limit", "--runs", "--yes", "--upload"],
};
const BOOL = new Set(["--today", "--in-place", "--report", "--trace", "--yes", "--upload"]);

export function parseArgs(argv: string[]): Args {
  const [command, ...rest] = argv;
  if (!command || !(command in FLAGS)) throw new Error(`Unknown command: ${command ?? "(none)"}. Use drill, close, prove, check, verify or mcp.`);
  const flags: Record<string, string | true> = {};
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    if (!FLAGS[command].includes(a)) throw new Error(`Unknown option for ${command}: ${a}`);
    if (BOOL.has(a)) flags[a] = true;
    else {
      const v = rest[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} needs a value`);
      flags[a] = v;
    }
  }
  const str = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);
  const runs = Number(str("--runs") ?? 3);
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new Error("--runs must be between 1 and 10");
  const framework = str("--framework") as Framework | undefined;
  if (framework && !isFramework(framework)) throw new Error(`--framework must be one of: ${FRAMEWORK_IDS.join(", ")}`);

  const dir = str("--dir")?.replace(/^(\.\/)+|\/+$/g, "").replace(/^\.$/, "") || undefined;
  const whole = (k: string, max: number) => {
    const v = str(k);
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${k} must be a whole number from 1 to ${max}`);
    return n;
  };
  const upload = flags["--upload"] === true;
  if (command === "drill") {
    if (str("--from") && !upload) throw new Error("drill --from sends a saved report, so it needs --upload");
    return { command, repo: str("--repo") ?? ".", head: str("--head") ?? "HEAD", dir, framework, install: str("--install"), limit: whole("--limit", 200) ?? 30, commits: whole("--commits", 20_000), parallel: whole("--parallel", 16), minutes: whole("--minutes", 1440), trace: flags["--trace"] === true, reviewer: str("--reviewer"), reviews: whole("--reviews", 50) ?? 10, yes: flags["--yes"] === true, json: str("--json"), upload, from: str("--from") };
  }
  if (command === "close") {
    if (!str("--from") === !str("--fix")) throw new Error("close needs --from <report.json> (from aftershock drill --json) or --fix <commit>");
    return { command, repo: str("--repo") ?? ".", dir, framework, install: str("--install"), from: str("--from"), fix: str("--fix"), limit: whole("--limit", 200) ?? 10, runs, yes: flags["--yes"] === true, upload };
  }
  if (command === "mcp") return { command, repo: str("--repo") ?? ".", dir, framework, install: str("--install") };
  if (command === "verify") {
    const m = positional[0]?.match(/^[A-Za-z]+-(\d+)$|^(\d+)$/);
    if (!m) throw new Error("verify needs an incident like INC-12");
    return { command: "verify", incident: Number(m[1] ?? m[2]) };
  }
  if (command === "prove") {
    if (!str("--fix")) throw new Error("prove needs --fix <commit>");
    if (!str("--test")) throw new Error("prove needs --test <path to the test file>");
    return { command: "prove", today: flags["--today"] === true, dir, fix: str("--fix")!, test: str("--test")!, repo: str("--repo") ?? ".", framework, install: str("--install"), runs };
  }
  const pr = str("--pr") ? Number(str("--pr")) : undefined;
  if (pr !== undefined && !Number.isInteger(pr)) throw new Error("--pr must be a number");
  return { command: "check", head: str("--head") ?? "HEAD", repo: str("--repo") ?? ".", tests: str("--tests") ?? "tests/aftershock", framework, install: str("--install"), runs, inPlace: flags["--in-place"] === true, pr, report: flags["--report"] === true };
}

export function exitCodeForCheck(verdicts: PrVerdict[]): number {
  const v = aggregatePr(verdicts);
  return v === "recur" ? 1 : v === "inconclusive" ? 2 : 0;
}

export function exitCodeForProve(status: "proven" | "rejected" | "unproven"): number {
  return status === "proven" ? 0 : 2;
}
