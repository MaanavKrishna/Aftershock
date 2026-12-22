import type Anthropic from "@anthropic-ai/sdk";
import type { CompleteOptions, Completion, Message, ModelConfig } from "./provider";
import { InvalidModelOutput } from "./validate";

export const CLAUDE_ROUTINE = "claude-haiku-5-5";
export const CLAUDE_HARD = "claude-sonnet-5-6";

type Request = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/** Neither model accepts a temperature; effort is the control. Thinking counts toward max_tokens, so leave room for it. */
export function claudeRequest(cfg: ModelConfig, messages: Message[], opts: CompleteOptions = {}): Request {
  const model = opts.role === "hard" ? (cfg.hardModel ?? cfg.model) : cfg.model;
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  return {
    model,
    max_tokens: opts.maxTokens ?? 16_000,
    ...(system ? { system } : {}),
    messages: messages.filter((m) => m.role === "user").map((m) => ({ role: "user" as const, content: m.content })),
    output_config: { effort: opts.effort ?? "low", ...(opts.schema ? { format: { type: "json_schema" as const, schema: opts.schema } } : {}) },
    // Security-related code is sometimes declined; Sonnet can then hand the same request to another Claude model. Haiku can't.
    ...(model.startsWith("claude-sonnet") ? { fallbacks: "default" as const, betas: ["server-side-fallback-2026-07-01"] } : {}),
  };
}

const PROBLEMS: Record<string, string> = {
  refusal: "The model declined this request",
  max_tokens: "The model's reply was cut off before it finished",
  model_context_window_exceeded: "The request was too long for the model",
  schema_enforcement_failed: "The model did not return the requested format",
};

/** Only a reply that finished normally counts. Anything else is "no answer", never a partial one. */
export function readClaude(res: Pick<Anthropic.Beta.Messages.BetaMessage, "content" | "stop_reason" | "model" | "usage">): Completion {
  if (res.stop_reason !== "end_turn") throw new InvalidModelOutput(PROBLEMS[res.stop_reason ?? ""] ?? "The model did not finish its reply");
  // When another model takes over half-way, its text continues the first one's.
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  if (!text.trim()) throw new InvalidModelOutput("The model returned an empty reply");
  return { text, tokens: res.usage.input_tokens + res.usage.output_tokens, model: res.model };
}

/** Streams so long replies don't hit idle timeouts; callers retry transient failures (lib/model/retry.ts). */
export async function claudeClient(cfg: ModelConfig, messages: Message[], opts?: CompleteOptions): Promise<Completion> {
  const { default: Client } = await import("@anthropic-ai/sdk");
  const client = new Client({ apiKey: cfg.apiKey, authToken: null, baseURL: cfg.baseURL, timeout: 90_000, maxRetries: 0 });
  const stream = client.beta.messages.stream(claudeRequest(cfg, messages, opts), { signal: AbortSignal.timeout(240_000) });
  return readClaude(await stream.finalMessage());
}
