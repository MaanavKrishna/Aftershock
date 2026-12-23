/** What the server actions beside this file share. It has no "use server", so nothing here can be called from a browser. */

export type FormState = { error?: string; ok?: string; fields?: Record<string, string>; token?: string };

/** Turns "aa86f56", "#44", "44" or a GitHub PR/commit URL into a fix reference. */
export async function parseFixRef(raw: string): Promise<{ sha?: string; pr?: number } | null> {
  const v = raw.trim();
  if (!v) return {};
  const pr = v.match(/(?:^#?|\/pull\/)(\d{1,7})$/);
  if (pr) return { pr: Number(pr[1]) };
  const sha = v.match(/(?:^|\/commit\/)([0-9a-f]{7,40})$/i);
  if (sha) return { sha: sha[1].toLowerCase() };
  return null;
}

export async function snapshotDeleter() {
  const { dbCacheStore } = await import("@/lib/runner/cacheStore");
  const store = dbCacheStore();
  return (id: string) => store.deleteSnapshot(id);
}

/** Every destructive action needs a typed confirmation, and is written to the audit log. */
export const confirmed = (form: FormData, expected: string) => String(form.get("confirm") ?? "").trim() === expected;

export async function signOut() {
  const { cookies } = await import("next/headers");
  const { SESSION_COOKIE } = await import("@/lib/auth/token");
  (await cookies()).delete(SESSION_COOKIE);
}
