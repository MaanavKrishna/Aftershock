"use server";
import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/scope";
import { confirmed, snapshotDeleter, type FormState } from "./shared";

export async function setRepoSetting(form: FormData): Promise<void> {
  const { scope, allowed } = await authorize("manageRepositories");
  if (!allowed) return;
  const repo = await scope.repo(String(form.get("repoId")));
  if (!repo) return;
  const field = String(form.get("field"));
  const value = String(form.get("value"));
  if (field === "runner" && (value === "sandbox" || value === "actions")) await scope.updateRepo(repo.id, { runner: value });
  if (field === "checkMode" && (value === "blocking" || value === "advisory")) await scope.updateRepo(repo.id, { checkMode: value });
  if (field === "installCmd" && value.trim()) await scope.updateRepo(repo.id, { installCmd: value.trim().slice(0, 300) });
  revalidatePath("/repositories");
}

export async function deleteRepositoryAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session, scope, allowed } = await authorize("manageRepositories");
  if (!allowed) return { error: "Only owners and admins can remove repositories." };
  const repo = await scope.repo(String(form.get("repoId")));
  if (!repo) return { error: "That repository is not in this workspace." };
  if (!confirmed(form, repo.name)) return { error: `The confirmation did not match. Type ${repo.name} exactly.` };
  const { deleteRepository } = await import("@/lib/data/lifecycle");
  await deleteRepository(session.workspaceId, repo.id, session.userId, "removed in Aftershock", await snapshotDeleter());
  revalidatePath("/", "layout");
  return { ok: `${repo.name} was removed. Remove it from the GitHub App too, or it will be added again.` };
}

/** Opens or updates the bot pull request that writes this repository's lessons into AGENTS.md. */
export async function syncLessonsAction(_p: FormState, form: FormData): Promise<FormState> {
  const { session, allowed } = await authorize("manageRepositories");
  if (!allowed) return { error: "Only owners and admins can do this." };
  const { syncAgentsMd } = await import("@/lib/github/agentsSync");
  try {
    const r = await syncAgentsMd(session.workspaceId, String(form.get("repoId") ?? ""));
    if (r.status === "opened") return { ok: `Pull request #${r.pr} updates AGENTS.md. Merge it to share the lessons with coding agents.` };
    if (r.status === "up to date") return { ok: "AGENTS.md already has every lesson." };
    if (r.status === "not connected") return { error: "Install the GitHub App on this repository first." };
    return { error: "This repository has no proven lessons yet." };
  } catch (err) {
    return { error: `GitHub refused the change: ${err instanceof Error ? err.message.slice(0, 160) : "unknown error"}` };
  }
}
