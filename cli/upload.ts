import { exec } from "@/lib/runner/exec";
import type { CloseUpload, DrillUpload } from "@/lib/drill/upload";

/** Where a result goes, and under which repository. */
export type Destination = { url: string; token: string; repository: string };

/** The GitHub name in a remote's address, whichever way it is written. */
export const githubName = (remote: string) => remote.trim().match(/github\.com[:/]+([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1] ?? null;

/** Read before any long work starts, so a missing setting costs nothing. */
export async function destination(dir: string): Promise<Destination> {
  const url = process.env.AFTERSHOCK_URL?.replace(/\/+$/, "");
  const token = process.env.AFTERSHOCK_TOKEN;
  if (!url || !token) throw new Error("--upload needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN. Create a token with write access in Settings → API tokens");
  const remote = await exec("git", ["-C", dir, "config", "--get", "remote.origin.url"], { timeoutMs: 10_000, stdoutOnly: true });
  const repository = githubName(remote.code === 0 ? remote.out : "");
  if (!repository) throw new Error("--upload needs to know which repository this is. Give it a GitHub remote called origin");
  return { url, token, repository };
}

export async function send<T>(to: Destination, body: DrillUpload | CloseUpload): Promise<T> {
  const res = await fetch(`${to.url}/api/v1/drills`, { method: "POST", headers: { Authorization: `Bearer ${to.token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch((err: Error) => {
    throw new Error(`${to.url} could not be reached (${(err.cause as { code?: string } | undefined)?.code ?? err.message})`);
  });
  const answer = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !answer) throw new Error(answer?.error ?? `${to.url} answered ${res.status}`);
  return answer;
}
