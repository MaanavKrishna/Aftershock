import type { Runner } from "@/lib/runner/types";
import type { Framework } from "@/lib/runner/types";

export type DraftInput = {
  workspaceId: string;
  key: string;
  incident: { title: string; trigger: string; observed: string; expected: string };
  framework: Framework;
  testDir: string;
  fixTitle: string;
  diff: string;
  changedFiles: string[];
  context: { name: string; note: string; content: string }[];
  feedback?: string;
  hint?: string;
  previous?: string;
  /** An earlier draft in this run failed or never arrived. */
  retry?: boolean;
};
export type Draft = { path: string; code: string; model: string; tokens?: number };
export interface Drafter {
  draft(input: DraftInput): Promise<Draft>;
}
export type BotPrInput = { workspaceId: string; repoId: string; incidentId: string; key: string; title: string; path: string; code: string; parentSha: string; fixSha: string; /** Defaults to aftershock/<key>. */ branch?: string };

export type Deps = {
  runner: () => Runner;
  drafter: () => Drafter;
  openBotPr: (input: BotPrInput) => Promise<number | null>;
  /** Short-lived token for cloning a private repo (GitHub App installation token). */
  tokenFor: (repo: { workspaceId: string; fullName: string }) => Promise<string | undefined>;
  /** Base back-off between transient model failures. */
  retryDelayMs: number;
  /** Install cache storage (tests swap in memory). */
  cacheStore?: import("@/lib/runner/cache").CacheStore;
};

let override: Partial<Deps> = {};

/** Tests swap in fakes; production resolves real implementations lazily. */
export function setDeps(d: Partial<Deps>) {
  override = d;
}

async function defaultRunner(): Promise<Runner> {
  const which = process.env.AFTERSHOCK_RUNNER ?? (process.env.VERCEL || process.env.VERCEL_OIDC_TOKEN ? "sandbox" : "docker");
  if (which === "sandbox") return new (await import("@/lib/runner/sandbox")).SandboxRunner();
  return new (await import("@/lib/runner/docker")).DockerRunner();
}

/** Stands in for the real runner while the operator kill switch is on. */
const pausedRunner: Runner = {
  kind: "docker",
  run: async (spec) => ({
    installOk: false,
    results: Array.from({ length: spec.runs }, () => ({ outcome: "error" as const, durationMs: 0, message: "Runs are paused by the operator. Try again later." })),
    log: "Runs are paused by the operator.",
    cpuMs: 0,
    wallMs: 0,
  }),
};

async function overQuota(workspaceId: string): Promise<boolean> {
  const { scoped } = await import("@/lib/db/queries/scope");
  const u = await scoped(workspaceId).usage();
  return u.sandboxCpuMs >= u.allowanceMs;
}

const quotaReport = (spec: { runs: number }) => {
  const message = "This workspace has used its sandbox hours for the month. Runs resume on the 1st, or switch the repository to run on GitHub Actions.";
  return { installOk: false, results: Array.from({ length: spec.runs }, () => ({ outcome: "error" as const, durationMs: 0, message })), log: message, cpuMs: 0, wallMs: 0 };
};

export async function deps(): Promise<Deps> {
  const { runsDisabled } = await import("@/lib/flags");
  const raw = runsDisabled() ? pausedRunner : override.runner ? override.runner() : await defaultRunner();
  const { runSafely } = await import("@/lib/runner/safeRun");
  // Every caller gets results, never an exception, when a runner cannot start.
  const { cachedRun } = await import("@/lib/runner/cache");
  const store = override.cacheStore ?? (await import("@/lib/runner/cacheStore")).dbCacheStore();
  const cached: Runner = { kind: raw.kind, run: (spec) => cachedRun(raw, spec, store) };
  // The hosted sandbox is shared by every workspace: once one has used its monthly hours, its runs stop
  // with a reason instead of eating into everyone else's capacity. Docker (self-hosted) runs are free.
  const runner: Runner = {
    kind: raw.kind,
    run: async (spec) => {
      if (raw.kind === "sandbox" && spec.cache?.workspaceId && (await overQuota(spec.cache.workspaceId))) return quotaReport(spec);
      return runSafely(cached, spec);
    },
  };
  const drafter = override.drafter ? override.drafter() : (await import("@/lib/model/draft")).modelDrafter();
  return {
    runner: () => runner,
    drafter: () => drafter,
    openBotPr: override.openBotPr ?? (async (i) => (await import("@/lib/github/botPr")).openBotPr(i)),
    tokenFor: override.tokenFor ?? (async (r) => (await import("@/lib/github/app")).installationTokenFor(r.workspaceId, r.fullName)),
    retryDelayMs: override.retryDelayMs ?? 5_000,
  };
}
