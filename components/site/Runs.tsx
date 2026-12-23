import { Check, Cross } from "@/components/ui/icons";

/** Three runs of one test. The words beside it say the same thing, so this is decoration for screen readers. */
export function Runs({ kind }: { kind: "fail" | "pass" }) {
  return (
    <span className="flex gap-1" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span key={i} className={`flex h-6 w-6 items-center justify-center rounded-chip ${kind === "fail" ? "bg-recur-soft text-recur" : "bg-proven-soft text-proven"}`}>
          {kind === "fail" ? <Cross size={12} /> : <Check size={12} />}
        </span>
      ))}
    </span>
  );
}
