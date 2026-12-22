"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorize, currentScope } from "@/lib/auth/scope";
import { incidentKey } from "@/lib/domain/ids";
import { listImportableIssues } from "@/lib/github/issues";
import { recordActivity } from "@/lib/notify/outbox";
import { confirmed, parseFixRef, type FormState } from "./shared";

const incidentSchema = z.object({
  title: z.string().trim().min(3, "Give the incident a title of at least 3 characters.").max(200),
  repoId: z.string().min(1, "Choose a repository."),
  severity: z.enum(["SEV-1", "SEV-2", "SEV-3"]),
  trigger: z.string().trim().max(4000),
  observed: z.string().trim().min(3, "Describe what the system did.").max(4000),
  expected: z.string().trim().min(3, "Describe what it should have done.").max(4000),
  fix: z.string().trim().max(300),
  intent: z.enum(["save", "travel"]),
  source: z.enum(["form", "postmortem"]).default("form"),
});

const insertIncident = async (...a: Parameters<typeof import("@/lib/incidents/create").insertIncident>) => (await import("@/lib/incidents/create")).insertIncident(...a);

export async function createIncident(_prev: FormState, form: FormData): Promise<FormState> {
  const { scope, session } = await currentScope();
  const parsed = incidentSchema.safeParse(Object.fromEntries(form));
  const fields = Object.fromEntries([...form].map(([k, v]) => [k, String(v)]));
  if (!parsed.success) return { error: parsed.error.issues[0].message, fields };
  const d = parsed.data;
  if (!(await scope.repo(d.repoId))) return { error: "That repository is not in this workspace.", fields };
  const fix = await parseFixRef(d.fix);
  if (fix === null) return { error: "Enter the fix as a commit SHA, a PR number like #44, or a GitHub URL.", fields };
  const ws = await scope.workspace();
  const row = await insertIncident(session.workspaceId, {
    repoId: d.repoId, title: d.title, severity: d.severity, trigger: d.trigger, observed: d.observed, expected: d.expected, source: d.source,
    fixSha: fix.sha ?? null, fixPr: fix.pr ?? null, status: "awaiting_fix",
    statusReason: fix.sha || fix.pr ? null : "No fix linked yet. Link the fix commit or PR to start time travel.",
  });
  await recordActivity({ workspaceId: session.workspaceId, incidentId: row.id, title: `${incidentKey(ws?.incidentPrefix ?? "INC", row.number)} recorded`, detail: d.source === "postmortem" ? "From a postmortem" : "From the form", tone: "neutral", event: "incident.opened" });
  if (d.intent === "travel" && (fix.sha || fix.pr)) {
    const { startTimeTravel } = await import("@/lib/workflows/start");
    await startTimeTravel(row.id);
    redirect(`/incidents/${row.number}/travel`);
  }
  revalidatePath("/incidents");
  redirect(`/incidents/${row.number}`);
}

export async function importIssue(form: FormData): Promise<void> {
  const { scope, session } = await currentScope();
  const key = String(form.get("issue") ?? "");
  const issue = (await listImportableIssues(scope)).find((i) => `${i.repoId}:${i.number}` === key);
  if (!issue) redirect("/incidents/new?tab=issue&error=issue_missing");
  const ws = await scope.workspace();
  const { importIssueAsIncident } = await import("@/lib/incidents/create");
  const { row, hasFix } = await importIssueAsIncident(session.workspaceId, ws?.incidentPrefix ?? "INC", issue);
  if (hasFix && form.get("intent") === "travel") {
    const { startTimeTravel } = await import("@/lib/workflows/start");
    await startTimeTravel(row.id);
    redirect(`/incidents/${row.number}/travel`);
  }
  redirect(`/incidents/${row.number}`);
}

export async function extractPostmortem(_prev: FormState, form: FormData): Promise<FormState> {
  const { scope, session } = await currentScope();
  const text = String(form.get("postmortem") ?? "").trim();
  if (text.length < 40) return { error: "Paste the postmortem text — at least a few sentences.", fields: { postmortem: text } };
  try {
    const { extractIncident } = await import("@/lib/model/extract");
    const fields = await extractIncident(text, session.workspaceId);
    const { guessRepoId } = await import("@/lib/domain/guessRepo");
    const repoId = guessRepoId(text, await scope.repos());
    return { ok: "Extracted — check before saving", fields: { ...fields, ...(repoId ? { repoId } : {}), source: "postmortem", postmortem: text } };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "The model could not extract this postmortem.", fields: { postmortem: text } };
  }
}

export async function addNote(form: FormData): Promise<void> {
  const { scope, session } = await currentScope();
  const inc = await scope.getIncidentById(String(form.get("incidentId")));
  const text = String(form.get("text") ?? "").trim();
  if (!inc) redirect("/incidents");
  if (text) await scope.addNote(inc.id, session.userId, text);
  revalidatePath(`/incidents/${inc.number}`);
}

export async function deleteIncidentAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session, scope, allowed } = await authorize("manageWorkspace");
  if (!allowed) return { error: "Only owners and admins can delete incidents." };
  const inc = await scope.getIncidentById(String(form.get("incidentId")));
  if (!inc) return { error: "That incident no longer exists." };
  const ws = await scope.workspace();
  const key = incidentKey(ws?.incidentPrefix ?? "INC", inc.number);
  if (!confirmed(form, key)) return { error: `The confirmation did not match. Type ${key} exactly.` };
  const { deleteIncident } = await import("@/lib/data/lifecycle");
  await deleteIncident(session.workspaceId, inc.number, session.userId);
  revalidatePath("/", "layout");
  redirect("/incidents");
}

/** Imports every waiting closed incident issue (up to 25) and proves those with fixes in the background. */
export async function backfillAction(form: FormData): Promise<void> {
  const { session, allowed } = await authorize("recordIncident");
  if (!allowed) return;
  const limit = Math.max(1, Math.min(25, Number(form.get("limit")) || 25));
  const { startBackfill } = await import("@/lib/workflows/start");
  await startBackfill(session.workspaceId, limit);
  const { audit } = await import("@/lib/data/lifecycle");
  await audit(session.workspaceId, session.userId, "incidents.backfill", `${limit} issues`);
  redirect("/incidents?backfill=started");
}

/** Corrects an incident's title and description. The proof, if any, is unchanged. */
export async function editIncident(_p: FormState, form: FormData): Promise<FormState> {
  const { scope, session, allowed } = await authorize("recordIncident");
  if (!allowed) return { error: "You can’t edit incidents in this workspace." };
  const text = (k: string, max: number) => String(form.get(k) ?? "").trim().slice(0, max);
  const title = text("title", 200);
  if (title.length < 3) return { error: "Give the incident a title." };
  const inc = await scope.updateIncident(String(form.get("incidentId") ?? ""), { title, trigger: text("trigger", 4000), observed: text("observed", 4000), expected: text("expected", 4000), updatedAt: new Date() });
  if (!inc) return { error: "Incident not found." };
  const { audit } = await import("@/lib/data/lifecycle");
  await audit(session.workspaceId, session.userId, "incident.edited", `#${inc.number}`, title);
  revalidatePath(`/incidents/${inc.number}`);
  return { ok: "Details saved." };
}
