"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { currentScope } from "@/lib/auth/scope";
import { recordActivity } from "@/lib/notify/outbox";
import { parseFixRef } from "./shared";

export async function linkFix(form: FormData): Promise<void> {
  const { scope, session } = await currentScope();
  const inc = await scope.getIncidentById(String(form.get("incidentId")));
  if (!inc) redirect("/incidents");
  const fix = await parseFixRef(String(form.get("fix") ?? ""));
  if (!fix || (!fix.sha && !fix.pr)) redirect(`/incidents/${inc.number}?error=fix`);
  await scope.updateIncident(inc.id, { fixSha: fix.sha ?? null, fixPr: fix.pr ?? null, parentSha: null, statusReason: null, updatedAt: new Date() });
  await recordActivity({ workspaceId: session.workspaceId, incidentId: inc.id, title: "Fix linked", detail: fix.sha ? fix.sha : `PR #${fix.pr}`, tone: "pass" });
  const { startTimeTravel } = await import("@/lib/workflows/start");
  await startTimeTravel(inc.id);
  redirect(`/incidents/${inc.number}/travel`);
}

export async function retryTimeTravel(form: FormData): Promise<void> {
  const { scope } = await currentScope();
  const inc = await scope.getIncidentById(String(form.get("incidentId")));
  if (!inc) redirect("/incidents");
  const hint = String(form.get("hint") ?? "").trim().slice(0, 2000);
  const { startTimeTravel } = await import("@/lib/workflows/start");
  await startTimeTravel(inc.id, { hint: hint || undefined });
  redirect(`/incidents/${inc.number}/travel`);
}

/** Runs Epicenter again for a proven incident, e.g. after more history arrives. */
export async function searchEpicenter(form: FormData): Promise<void> {
  const { scope } = await currentScope();
  const inc = await scope.getIncidentById(String(form.get("incidentId")));
  if (!inc) redirect("/incidents");
  const mem = await scope.memoryForIncident(inc.id);
  if (mem) {
    await scope.updateIncident(inc.id, { epicenter: null });
    const { startEpicenter } = await import("@/lib/workflows/start");
    await startEpicenter(mem.id);
  }
  revalidatePath(`/incidents/${inc.number}`);
}

/** Re-runs an earlier incident's memory tests on the default branch now (the nightly re-check, on demand). */
export async function rerunRelated(form: FormData): Promise<void> {
  const { scope } = await currentScope();
  const tests = await scope.memoryTestsForIncident(String(form.get("incidentId") ?? ""));
  const { startNightly } = await import("@/lib/workflows/start");
  for (const t of tests) await startNightly(t.id);
  revalidatePath("/incidents");
}

/** Confirms the suggested fix: links it and starts time travel. */
export async function acceptSuggestedFix(form: FormData): Promise<void> {
  const { scope, session } = await currentScope();
  const inc = await scope.getIncidentById(String(form.get("incidentId") ?? ""));
  if (!inc?.suggestedFix || inc.status !== "awaiting_fix") return;
  const fix = inc.suggestedFix;
  await scope.updateIncident(inc.id, { fixSha: fix.sha, fixPr: fix.pr, fixTitle: fix.title, parentSha: null, suggestedFix: null, statusReason: null, updatedAt: new Date() });
  await recordActivity({ workspaceId: session.workspaceId, incidentId: inc.id, title: "Fix linked", detail: `PR #${fix.pr} (suggested)`, tone: "pass" });
  const { startTimeTravel } = await import("@/lib/workflows/start");
  await startTimeTravel(inc.id);
  redirect(`/incidents/${inc.number}/travel`);
}

export async function dismissSuggestedFix(form: FormData): Promise<void> {
  const { scope } = await currentScope();
  await scope.updateIncident(String(form.get("incidentId") ?? ""), { suggestedFix: null });
  revalidatePath("/incidents");
}

/** Proves one more test for an already proven incident (another level, another angle). */
export async function addAnotherTest(form: FormData): Promise<void> {
  const { scope } = await currentScope();
  const inc = await scope.getIncidentById(String(form.get("incidentId") ?? ""));
  if (!inc || inc.status !== "proven") return;
  const hint = String(form.get("hint") ?? "").trim().slice(0, 500) || undefined;
  const { startTimeTravel } = await import("@/lib/workflows/start");
  await startTimeTravel(inc.id, { additional: true, hint });
  redirect(`/incidents/${inc.number}/travel`);
}
