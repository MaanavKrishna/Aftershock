"use client";
import { useActionState } from "react";
import { dismissGap } from "@/app/(app)/actions/drills";
import type { FormState } from "@/app/(app)/actions/shared";
import { buttonClass } from "@/components/ui/Button";
import { FormMessage, SelectField, TextField } from "@/components/ui/Field";
import { DISMISS_REASONS } from "@/lib/domain/drill";

/** Says that a gap isn't worth a test, and why. Opens under the gap it belongs to. */
export function DismissForm({ resultId, title }: { resultId: string; title: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(dismissGap, {});
  return (
    <details className="group open:w-full">
      <summary aria-label={`Dismiss: ${title}`} className={buttonClass("secondary", "md", "list-none group-open:bg-s2 [&::-webkit-details-marker]:hidden")}>
        Dismiss
      </summary>
      <form action={action} aria-busy={pending} className="mt-3 flex flex-wrap items-end gap-3 rounded-control bg-s2 p-4">
        <input type="hidden" name="resultId" value={resultId} />
        <SelectField label="Why it needs no test" name="reason" defaultValue="" className="min-w-0 flex-1 basis-52">
          <option value="">Another reason (say which)</option>
          {DISMISS_REASONS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </SelectField>
        <TextField label="Anything to add" name="note" maxLength={400} autoComplete="off" className="flex-1 basis-52" />
        <button type="submit" disabled={pending} className={buttonClass("primary", "md")}>
          {pending ? "Dismissing…" : "Dismiss gap"}
        </button>
        <div className="basis-full empty:hidden">
          <FormMessage error={state.error} />
        </div>
      </form>
    </details>
  );
}
