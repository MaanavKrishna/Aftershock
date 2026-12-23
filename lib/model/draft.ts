import type { Drafter, DraftInput } from "@/lib/timetravel/deps";
import { complete } from "./provider";
import { fence } from "./fence";
import { DRAFT_SYSTEM } from "./prompts";
import { DRAFT_SCHEMA } from "./schemas";
import { parseModelJson, validateDraft } from "./validate";
import { frameworkDef } from "@/lib/runner/frameworks";

export function draftPrompt(i: DraftInput): string {
  const parts = [
    `Incident ${i.key}. Framework: ${i.framework}. Put the test at ${frameworkDef(i.framework).draftHint(i.testDir)}.`,
    fence("incident", `Title: ${i.incident.title}\nTrigger: ${i.incident.trigger}\nObserved: ${i.incident.observed}\nExpected: ${i.incident.expected}`),
    fence("fix diff", `Fix commit: ${i.fixTitle}\nChanged files: ${i.changedFiles.join(", ")}\n\n${i.diff.slice(0, 40_000)}`),
    ...i.context.map((c) => fence(`file ${c.name} (${c.note})`, c.content)),
  ];
  if (i.previous) parts.push(fence("previous draft", i.previous));
  if (i.feedback) parts.push(`Why the previous draft was not admitted: ${i.feedback}`);
  if (i.hint) parts.push(fence("hint from the team", i.hint));
  return parts.join("\n\n");
}

export function modelDrafter(): Drafter {
  return {
    async draft(input) {
      const res = await complete(input.workspaceId, [
        { role: "system", content: DRAFT_SYSTEM },
        { role: "user", content: draftPrompt(input) },
      ], { role: input.retry || input.previous || input.feedback ? "hard" : "routine", schema: DRAFT_SCHEMA, effort: "medium" }); // a failed draft goes to the stronger model
      const draft = validateDraft(parseModelJson(res.text), { framework: input.framework, testDir: input.testDir });
      return { ...draft, model: res.model, tokens: res.tokens };
    },
  };
}
