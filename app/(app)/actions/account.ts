"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { currentScope } from "@/lib/auth/scope";
import { confirmed, signOut, snapshotDeleter, type FormState } from "./shared";

export async function deleteAccountAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session } = await currentScope();
  if (!confirmed(form, "delete my account")) return { error: "The confirmation did not match. Type delete my account exactly." };
  const { deleteAccount } = await import("@/lib/data/lifecycle");
  try {
    await deleteAccount(session.userId, await snapshotDeleter());
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Your account could not be deleted." };
  }
  await signOut();
  redirect("/");
}

/** Signs out one of your own sessions (another device). */
export async function revokeSessionAction(form: FormData): Promise<void> {
  const { session } = await currentScope();
  const { revokeSession } = await import("@/lib/auth/sessions");
  await revokeSession(session.userId, String(form.get("sid") ?? ""));
  revalidatePath("/settings");
}

/** Signs out every session except this one. */
export async function revokeOtherSessionsAction(): Promise<void> {
  const { session } = await currentScope();
  if (!session.sid) return;
  const { revokeOtherSessions } = await import("@/lib/auth/sessions");
  await revokeOtherSessions(session.userId, session.sid);
  const { audit } = await import("@/lib/data/lifecycle");
  await audit(session.workspaceId, session.userId, "sessions.revoked_others");
  revalidatePath("/settings");
}
