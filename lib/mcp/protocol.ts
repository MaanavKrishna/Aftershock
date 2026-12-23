import { z } from "zod";

/** MCP over JSON-RPC, kept small: tools only, one request in and one reply out. The hosted and the local server share it. */
export type ToolResult = { text: string; data: Record<string, unknown>; isError?: boolean };
export type Tool<C> = {
  name: string;
  title: string;
  description: string;
  input: z.ZodType;
  /** What `data` holds. Clients read either the text or this, so both must say the same. */
  output?: z.ZodType;
  readOnly: boolean;
  /** Only offered to tokens with write access. */
  write?: boolean;
  /** Still answered, for clients set up before it was replaced, but no longer listed. */
  retired?: boolean;
  run: (args: never, ctx: C) => Promise<ToolResult>;
};
export type ServerInfo = { version: string; instructions: string };

/** The newest has no handshake: every request stands alone and names its version. The others start with `initialize`. */
export const STATELESS = "2026-07-28";
export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const VERSION_KEY = "io.modelcontextprotocol/protocolVersion";
const SERVER_KEY = "io.modelcontextprotocol/serverInfo";

type Id = string | number | null;
type Message = { jsonrpc?: string; id?: Id; method?: unknown; params?: unknown };
export type Reply = { jsonrpc: "2.0"; id: Id; result?: unknown; error?: { code: number; message: string; data?: unknown } };
export const rpcError = (id: Id, code: number, message: string, data?: unknown): Reply => ({ jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } });

const schema = (s: z.ZodType) => z.toJSONSchema(s, { io: "input" });

export async function handle<C>(raw: unknown, tools: readonly Tool<C>[], ctx: C, info: ServerInfo, mayWrite: boolean): Promise<Reply | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return rpcError(null, -32600, "Send one JSON-RPC 2.0 request object");
  const m = raw as Message;
  const id = m.id ?? null;
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return rpcError(id, -32600, "Invalid JSON-RPC 2.0 request");
  if (m.id === undefined) return null; // notification
  const params = (m.params && typeof m.params === "object" ? m.params : {}) as Record<string, unknown>;
  const asked = (params._meta as Record<string, unknown> | undefined)?.[VERSION_KEY];
  if (asked !== undefined && asked !== STATELESS && !PROTOCOL_VERSIONS.includes(String(asked))) return rpcError(id, -32022, "Unsupported protocol version", { supported: [STATELESS, ...PROTOCOL_VERSIONS], requested: String(asked) });
  const serverInfo = { name: "aftershock", title: "Aftershock", version: info.version };
  const stateless = asked === STATELESS || m.method === "server/discover";
  const ok = (result: Record<string, unknown>, cached = false): Reply => ({
    jsonrpc: "2.0", id,
    result: stateless ? { resultType: "complete", ...result, ...(cached ? { ttlMs: 300_000, cacheScope: "private" } : {}), _meta: { [SERVER_KEY]: serverInfo } } : result,
  });
  const capabilities = { tools: { listChanged: false } };
  const offered = tools.filter((t) => !t.write || mayWrite);
  switch (m.method) {
    case "server/discover":
      return ok({ supportedVersions: [STATELESS, ...PROTOCOL_VERSIONS], capabilities, instructions: info.instructions }, true);
    case "initialize": {
      const version = typeof params.protocolVersion === "string" && PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0];
      return ok({ protocolVersion: version, capabilities, serverInfo, instructions: info.instructions });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({
        tools: offered.filter((t) => !t.retired).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: schema(t.input), ...(t.output ? { outputSchema: schema(t.output) } : {}), annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, openWorldHint: false } })),
      }, true);
    case "tools/call": {
      // A read-only token gets the tool's own explanation rather than "unknown tool".
      const t = offered.find((x) => x.name === params.name) ?? tools.find((x) => x.name === params.name);
      if (!t) return rpcError(id, -32602, `Unknown tool: ${String(params.name)}. There are: ${offered.filter((x) => !x.retired).map((x) => x.name).join(", ")}`);
      const parsed = t.input.safeParse(params.arguments ?? {});
      if (!parsed.success) {
        // Said as a result, so the model that made the call sees how to put it right.
        const why = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`).join("; ");
        return ok({ content: [{ type: "text", text: `Those arguments don't fit ${t.name}. ${why}` }], isError: true });
      }
      try {
        const r = await t.run(parsed.data as never, ctx);
        return ok({ content: [{ type: "text", text: r.text }], ...(r.isError && t.output ? {} : { structuredContent: r.data }), isError: Boolean(r.isError) });
      } catch (e) {
        return ok({ content: [{ type: "text", text: `${t.name} failed: ${e instanceof Error ? e.message : String(e)}` }], isError: true });
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${m.method}`);
  }
}
