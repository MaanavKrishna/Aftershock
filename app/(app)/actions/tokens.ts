"use server";
import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/scope";
import { hashToken, newToken } from "@/lib/crypto";
import type { FormState } from "./shared";

export async function createToken(_prev: FormState, form: FormData): Promise<FormState> {
  const { scope: sc, session, allowed } = await authorize("manageTokens");
  if (!allowed) return { error: "Only owners and admins can do this." };
  const name = String(form.get("name") ?? "").trim() || "API token";
  const scope = form.get("scope") === "read" ? "read" : "write";
  const token = newToken();
  await sc.createToken({ name: name.slice(0, 100), prefix: `as_live_••••${token.slice(-4)}`, hash: hashToken(token), scope });
  const { audit } = await import("@/lib/data/lifecycle");
  await audit(session.workspaceId, session.userId, "token.created", name.slice(0, 100), scope);
  revalidatePath("/settings");
  return { ok: "Copy this token now. It will not be shown again.", token };
}

export async function revokeToken(form: FormData): Promise<void> {
  const { scope, allowed } = await authorize("manageTokens");
  if (!allowed) return;
  await scope.revokeToken(String(form.get("tokenId")));
  revalidatePath("/settings");
}
