"use server";
import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/scope";

async function setReportToken(token: string | undefined): Promise<void> {
  const { scope, session, allowed } = await authorize("manageWorkspace");
  if (!allowed) return;
  await scope.updateWorkspace({}, ({ reportToken: _old, ...rest }) => (token ? { ...rest, reportToken: token } : rest));
  const { audit } = await import("@/lib/data/lifecycle");
  await audit(session.workspaceId, session.userId, token ? "report.shared" : "report.unshared");
  revalidatePath("/insights");
}

/** Creates the secret link for the read-only reliability report. */
export async function shareReport(): Promise<void> {
  const { randomBytes } = await import("node:crypto");
  await setReportToken(`rr_${randomBytes(18).toString("base64url")}`);
}

export async function unshareReport(): Promise<void> {
  await setReportToken(undefined);
}
