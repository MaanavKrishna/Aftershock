/** The JSON each prompt asks for. Claude enforces it; every reply is still validated by its caller. */
const strings = (...keys: string[]) => ({ type: "object", properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])), required: keys, additionalProperties: false });
const list = { type: "array", items: { type: "string" } };

export const DRAFT_SCHEMA = strings("path", "code");
export const EXTRACT_SCHEMA = strings("title", "trigger", "observed", "expected", "fix");
export const FIX_SCHEMA = strings("path", "content", "explanation");
export const TRIAGE_SCHEMA = { type: "object", properties: { add: list }, required: ["add"], additionalProperties: false };
export const ASK_SCHEMA = { type: "object", properties: { answer: { type: "string" }, cite: list }, required: ["answer", "cite"], additionalProperties: false };
