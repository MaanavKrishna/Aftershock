/** Where a pull request check runs. Time travel always uses the sandbox (or Docker locally). */
export function pickRunner(repo: { runner: string }, quota: { remainingCpuMs: number }, hasWorkflow: boolean): "sandbox" | "actions" | "unavailable" {
  if (repo.runner === "actions") return "actions";
  if (quota.remainingCpuMs > 0) return "sandbox";
  return hasWorkflow ? "actions" : "unavailable";
}

/** What `pickRunner` does once the hours are used up, for people. `hasWorkflow` means results came from Actions in the last 90 days. */
export const AT_THE_LIMIT = "At the limit, pull request checks move to GitHub Actions in repositories that already report from there. Elsewhere they end as Inconclusive until the 1st.";
