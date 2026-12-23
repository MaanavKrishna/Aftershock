/** The JSON each prompt asks for. Claude enforces it; every reply is still validated by its caller. */
const strings = (...keys: string[]) => ({ type: "object", properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])), required: keys, additionalProperties: false });
const FINDING = { type: "object", properties: { file: { type: "string" }, line: { type: "integer" }, serious: { type: "boolean" }, text: { type: "string" } }, required: ["file", "line", "serious", "text"], additionalProperties: false };
export const FINDINGS_SCHEMA = { type: "object", properties: { findings: { type: "array", items: FINDING } }, required: ["findings"], additionalProperties: false };
export const MATCH_SCHEMA = { type: "object", properties: { match: { type: "integer" }, why: { type: "string" } }, required: ["match", "why"], additionalProperties: false };

const list = { type: "array", items: { type: "string" } };

export const DRAFT_SCHEMA = strings("path", "code");
export const EXTRACT_SCHEMA = strings("title", "trigger", "observed", "expected", "fix");
export const FIX_SCHEMA = strings("path", "content", "explanation");
export const TRIAGE_SCHEMA = { type: "object", properties: { add: list }, required: ["add"], additionalProperties: false };
export const ASK_SCHEMA = { type: "object", properties: { answer: { type: "string" }, cite: list }, required: ["answer", "cite"], additionalProperties: false };
export const CLOSE_PLAN_SCHEMA = { type: "object", properties: { worth: { type: "boolean" }, reason: { type: "string" }, symptom: { type: "string" }, how: { type: "string" } }, required: ["worth", "reason", "symptom", "how"], additionalProperties: false };
export const CLOSE_DRAFT_SCHEMA = strings("code");
