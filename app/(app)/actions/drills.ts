"use server";
import { revalidatePath } from "next/cache";
import { currentScope } from "@/lib/auth/scope";
import { DISMISS_REASONS } from "@/lib/domain/drill";
import type { FormState } from "./shared";

/** Any member can say that a gap isn't worth a test. It is easy to undo, and who said it is shown beside it. */
export async function dismissGap(_prev: FormState, form: FormData): Promise<FormState> {
  const { scope, session } = await currentScope();
  const picked = DISMISS_REASONS.find((r) => r === form.get("reason"));
  const note = String(form.get("note") ?? "").trim().slice(0, 400);
  if (!picked && !note) return { error: "Pick a reason or write one, so that the next person doesn’t have to look again." };
  const ok = await scope.setGap(String(form.get("resultId")), { state: "dismissed", reason: [picked, note].filter(Boolean).join(". ") }, session.userId);
  if (!ok) return { error: "This gap is no longer here. Reload the page." };
  revalidatePath("/drills", "layout");
  return { ok: "Dismissed." };
}

export async function reopenGap(form: FormData): Promise<void> {
  const { scope, session } = await currentScope();
  await scope.setGap(String(form.get("resultId")), { state: "open" }, session.userId);
  revalidatePath("/drills", "layout");
}
