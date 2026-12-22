"use server";
import { revalidatePath } from "next/cache";
import { authorize, currentScope } from "@/lib/auth/scope";
import { recordActivity } from "@/lib/notify/outbox";
import type { FormState } from "./shared";

export async function overrideCheck(_prev: FormState, form: FormData): Promise<FormState> {
  const { scope, session, allowed } = await authorize("override");
  if (!allowed) return { error: "Only owners and admins can do this." };
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 10) return { error: "Give a reason of at least 10 characters. It is recorded on the incident trail." };
  // The override and the check's flag are written in one transaction.
  const check = await scope.overrideCheck(String(form.get("checkId")), session.userId, reason);
  if (!check) return { error: "Check not found." };
  await recordActivity({ workspaceId: session.workspaceId, title: `PR #${check.prNumber} check overridden`, detail: reason.slice(0, 200), tone: "neutral", event: "check.overridden" });
  revalidatePath(`/pulls/${check.prNumber}`);
  return { ok: "Override recorded." };
}

export async function requestSuggestedFix(form: FormData): Promise<void> {
  const { scope } = await currentScope();
  const check = await scope.checkById(String(form.get("checkId")));
  if (!check) return;
  const { startSuggestFix } = await import("@/lib/workflows/start");
  await startSuggestFix(check.id);
  revalidatePath(`/pulls/${check.prNumber}`);
}
