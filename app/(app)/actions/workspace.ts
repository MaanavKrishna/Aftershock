"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/scope";
import { encrypt } from "@/lib/crypto";
import { confirmed, signOut, snapshotDeleter, type FormState } from "./shared";

export async function saveWorkspace(_prev: FormState, form: FormData): Promise<FormState> {
  const { scope, allowed } = await authorize("manageWorkspace");
  if (!allowed) return { error: "Only owners and admins can do this." };
  const name = String(form.get("name") ?? "").trim();
  const prefix = String(form.get("prefix") ?? "").trim().toUpperCase();
  if (name.length < 2) return { error: "Name must be at least 2 characters." };
  if (!/^[A-Z]{2,6}$/.test(prefix)) return { error: "Prefix must be 2–6 letters." };
  // Merge: other settings (feature flags) must survive saving this form.
  await scope.updateWorkspace({ name, incidentPrefix: prefix }, (current) => ({ ...current, autoImportIssues: form.get("autoImport") === "on", autoTravelOnMerge: form.get("autoTravel") === "on", issueLabel: String(form.get("label") || "incident").slice(0, 50) }));
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}

export async function finishOnboarding(form: FormData): Promise<void> {
  const { scope, allowed } = await authorize("manageRepositories");
  if (!allowed) redirect("/overview");
  const runner = form.get("runner") === "actions" ? "actions" : "sandbox";
  const { keepsKey, PROVIDERS } = await import("@/lib/model/provider");
  const provider = PROVIDERS.find((p) => p === form.get("provider")) ?? "claude";
  const chosen = new Set(form.getAll("repo").map(String));
  for (const r of await scope.repos()) {
    if (chosen.has(r.id)) await scope.updateRepo(r.id, { runner });
  }
  const config: Record<string, string> = { provider, model: provider === "claude" ? "" : String(form.get("model") ?? "") };
  if (provider === "custom") config.baseUrl = String(form.get("baseUrl") ?? "");
  const key = String(form.get("apiKey") ?? "").trim();
  const before = (await scope.integrations()).find((i) => i.kind === "model");
  await scope.upsertIntegration("model", config, key ? encrypt(key) : keepsKey(before?.config, { provider, baseUrl: config.baseUrl }) ? undefined : null);
  redirect("/incidents/new?tab=issue");
}

/** Turns a Labs feature on or off for this workspace (owners and admins). */
export async function setFlag(form: FormData): Promise<void> {
  const { scope, allowed } = await authorize("manageWorkspace");
  if (!allowed) return;
  const { FLAGS } = await import("@/lib/flags");
  const flag = String(form.get("flag") ?? "");
  if (!(flag in FLAGS)) return;
  const on = form.get("on") === "1";
  await scope.updateWorkspace({}, (current) => ({ ...current, flags: { ...current.flags, [flag]: on } }));
  revalidatePath("/settings");
}

export async function deleteWorkspaceAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session, scope, role } = await authorize("manageWorkspace");
  if (role !== "owner") return { error: "Only owners can delete the workspace." };
  const ws = await scope.workspace();
  if (!ws) return { error: "That workspace no longer exists." };
  if (!confirmed(form, ws.login)) return { error: `The confirmation did not match. Type ${ws.login} exactly.` };
  const { deleteWorkspace } = await import("@/lib/data/lifecycle");
  await deleteWorkspace(ws.id, session.userId, await snapshotDeleter());
  await signOut();
  redirect("/");
}

export async function changeMember(form: FormData): Promise<void> {
  const { session, scope, role } = await authorize("manageWorkspace");
  const targetId = String(form.get("userId"));
  const to = String(form.get("role")) as "owner" | "admin" | "member" | "remove";
  if (!["owner", "admin", "member", "remove"].includes(to)) return;
  const members = await scope.members();
  const target = members.find((m) => m.user.id === targetId);
  if (!target || !role) return;
  const { memberChange } = await import("@/lib/domain/members");
  const problem = memberChange({ actor: role, target: target.role, to, owners: members.filter((m) => m.role === "owner").length, self: targetId === session.userId });
  if (problem) redirect(`/settings?tab=team&error=${encodeURIComponent(problem)}`);
  await scope.setMemberRole(targetId, to);
  const { audit } = await import("@/lib/data/lifecycle");
  await audit(session.workspaceId, session.userId, to === "remove" ? "member.removed" : "member.role", target.user.login, to === "remove" ? "" : `${target.role} → ${to}`);
  revalidatePath("/settings");
}
