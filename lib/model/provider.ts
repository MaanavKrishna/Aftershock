import { CLAUDE_HARD, CLAUDE_ROUTINE, claudeClient } from "./claude";

/** `hardModel`: used for work the routine model finds difficult. Providers with one model use it for everything. */
export type ModelConfig = { provider: "claude" | "muse" | "gateway" | "custom"; baseURL: string; apiKey: string; model: string; hardModel?: string };
export const PROVIDERS = ["claude", "gateway", "custom", "muse"] as const;
export type Message = { role: "system" | "user"; content: string };
export type Completion = { text: string; tokens?: number; model: string };
export type CompleteOptions = {
  /** `routine` (default) is fast and cheap; `hard` is for retries and code repair. */
  role?: "routine" | "hard";
  schema?: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
};
type Client = (cfg: ModelConfig, messages: Message[], opts?: CompleteOptions) => Promise<Completion>;

const GATEWAY = "https://ai-gateway.vercel.sh/v1";
const CLAUDE_URL = "https://api.anthropic.com";
const MUSE_DEFAULT_URL = "https://api.meta.ai/v1";
const MUSE_DEFAULT_MODEL = "muse-spark-1.3-contributor";

/** Custom endpoints must be public https hosts: never loopback, private, link-local or internal names. */
export function isPublicHttpsUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal") || h.endsWith(".local")) return false;
  if (h.includes(":")) return !(h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80") || h === "::");
  const ip = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
  }
  return true;
}

/**
 * Workspace setting first, then the server's environment. Null means no model is available.
 * Claude is the default. "muse" was the default before v0.3, so a workspace that never added its own Muse key
 * follows the server to Claude as soon as ANTHROPIC_API_KEY is set.
 */
export function resolveModelConfig(stored: { config: Record<string, string>; apiKey?: string } | null, env: Record<string, string | undefined>): ModelConfig | null {
  const provider = (stored?.config.provider as ModelConfig["provider"] | undefined) ?? (env.ANTHROPIC_API_KEY || !env.MODEL_API_KEY ? "claude" : "muse");
  if (provider === "gateway") {
    const apiKey = stored?.apiKey ?? env.AI_GATEWAY_API_KEY;
    const model = stored?.config.model || env.AI_GATEWAY_MODEL;
    return apiKey && model ? { provider, baseURL: GATEWAY, apiKey, model } : null;
  }
  if (provider === "custom") {
    const apiKey = stored?.apiKey;
    const baseURL = stored?.config.baseUrl;
    const model = stored?.config.model;
    return apiKey && baseURL && model && isPublicHttpsUrl(baseURL) ? { provider, baseURL, apiKey, model } : null;
  }
  if (provider === "claude" || (!stored?.apiKey && env.ANTHROPIC_API_KEY)) {
    const apiKey = stored?.apiKey ?? env.ANTHROPIC_API_KEY;
    return apiKey ? { provider: "claude", baseURL: env.ANTHROPIC_BASE_URL || CLAUDE_URL, apiKey, model: CLAUDE_ROUTINE, hardModel: CLAUDE_HARD } : null;
  }
  const apiKey = stored?.apiKey ?? env.MODEL_API_KEY;
  if (!apiKey) return null;
  return { provider: "muse", baseURL: env.MODEL_BASE_URL || MUSE_DEFAULT_URL, apiKey, model: stored?.config.model || env.MODEL_NAME || MUSE_DEFAULT_MODEL };
}

let override: Client | null = null;
/** What a workspace will use, for display: never reads or needs the key itself. */
export function describeModel(stored: { config: Record<string, string>; hasKey: boolean } | null, env: Record<string, string | undefined>): { provider: ModelConfig["provider"]; models: string[] } | null {
  const cfg = resolveModelConfig(stored ? { config: stored.config, apiKey: stored.hasKey ? "set" : undefined } : null, env);
  return cfg && { provider: cfg.provider, models: [cfg.model, ...(cfg.hardModel ? [cfg.hardModel] : [])] };
}

/** A saved key belongs to one provider and address. Switching either must never send it somewhere new. */
export function keepsKey(before: Record<string, string> | undefined, after: { provider: string; baseUrl?: string }): boolean {
  return before?.provider === after.provider && (after.provider !== "custom" || before.baseUrl === after.baseUrl);
}

/** Tests replace the network client. */
export function setModelClient(c: Client | null) {
  override = c;
}

const openaiClient: Client = async (cfg, messages) => {
  const { default: OpenAI } = await import("openai");
  const client = new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseURL, timeout: 90_000, maxRetries: 0 }); // callers retry transient failures (lib/model/retry.ts)
  const res = await client.chat.completions.create({ model: cfg.model, messages });
  return { text: res.choices[0]?.message?.content ?? "", tokens: res.usage?.total_tokens, model: cfg.model };
};

export async function workspaceModel(workspaceId: string): Promise<ModelConfig | null> {
  if (override) return { provider: "claude", baseURL: "test", apiKey: "test", model: "test-model" };
  const { and, eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { decrypt } = await import("@/lib/crypto");
  const db = await getDb();
  const [row] = await db.select().from(s.integrations).where(and(eq(s.integrations.workspaceId, workspaceId), eq(s.integrations.kind, "model")));
  const stored = row ? { config: row.config, apiKey: row.secretCiphertext ? decrypt(row.secretCiphertext) : undefined } : null;
  return resolveModelConfig(stored, process.env);
}

export async function complete(workspaceId: string, messages: Message[], opts?: CompleteOptions): Promise<Completion> {
  const cfg = await workspaceModel(workspaceId);
  if (!cfg) throw new Error("No model is configured. Connect one in Integrations, or set ANTHROPIC_API_KEY on the server.");
  if (cfg.provider === "custom" && !override) await (await import("@/lib/net/safeFetch")).assertPublicHost(cfg.baseURL);
  return completeWith(cfg, messages, opts);
}

/** One call with a known configuration, for the command line, which has no workspace. */
export function completeWith(cfg: ModelConfig, messages: Message[], opts?: CompleteOptions): Promise<Completion> {
  return (override ?? (cfg.provider === "claude" ? claudeClient : openaiClient))(cfg, messages, opts);
}
