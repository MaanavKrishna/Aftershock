"use server";
import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/scope";
import { recordActivity } from "@/lib/notify/outbox";

/** Admins can release a quarantined test early (for example after fixing its flakiness). */
export async function releaseQuarantine(form: FormData): Promise<void> {
  const { scope, session, allowed } = await authorize("manageRepositories");
  if (!allowed) return;
  const t = await scope.releaseQuarantine(String(form.get("memoryTestId")));
  if (t) {
    await recordActivity({ workspaceId: t.workspaceId, incidentId: t.incidentId, title: "Memory test released from quarantine", detail: "Released by an admin", tone: "pass" });
    const { audit } = await import("@/lib/data/lifecycle");
    await audit(session.workspaceId, session.userId, "test.released", t.path);
  }
  revalidatePath("/memory");
}

/** Starts a still-guarding re-proof for one memory test. */
export async function reproveNow(form: FormData): Promise<void> {
  const { scope, allowed } = await authorize("manageRepositories");
  if (!allowed) return;
  const t = await scope.memoryTest(String(form.get("memoryTestId")));
  if (!t) return;
  const { startReproof } = await import("@/lib/workflows/start");
  await startReproof(t.id);
  revalidatePath("/memory");
}

/** Measures (again) how many small changes to the fixed lines a memory test catches. */
export async function measureStrength(form: FormData): Promise<void> {
  const { scope, allowed } = await authorize("manageRepositories");
  if (!allowed) return;
  const t = await scope.memoryTest(String(form.get("memoryTestId")));
  if (!t) return;
  const { startStrength } = await import("@/lib/workflows/start");
  await startStrength(t.id);
  revalidatePath("/memory");
}
