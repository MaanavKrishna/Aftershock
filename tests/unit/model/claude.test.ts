import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { claudeClient, claudeRequest, readClaude } from "@/lib/model/claude";
import * as schemas from "@/lib/model/schemas";
import { isTransientModelError } from "@/lib/model/retry";
import type { ModelConfig } from "@/lib/model/provider";

const cfg: ModelConfig = { provider: "claude", baseURL: "http://unused", apiKey: "sk-test", model: "claude-haiku-5-5", hardModel: "claude-sonnet-5-6" };
const ask = [{ role: "system" as const, content: "rules" }, { role: "user" as const, content: "question" }];

describe("request", () => {
  test("routine work goes to Haiku with explicit effort and no sampling settings", () => {
    const r = claudeRequest(cfg, ask, { schema: schemas.TRIAGE_SCHEMA });
    expect(r).toEqual({ model: "claude-haiku-5-5", max_tokens: 16_000, system: "rules", messages: [{ role: "user", content: "question" }], output_config: { effort: "low", format: { type: "json_schema", schema: schemas.TRIAGE_SCHEMA } } });
  });
  test("hard work goes to Sonnet, which may hand a declined request to another Claude model", () => {
    expect(claudeRequest(cfg, ask, { role: "hard", effort: "medium" })).toMatchObject({ model: "claude-sonnet-5-6", fallbacks: "default", betas: ["server-side-fallback-2026-07-01"], output_config: { effort: "medium" } });
  });
  test.each(Object.entries(schemas))("%s requires every key and allows no others", (_n, schema) => {
    expect(schema.additionalProperties).toBe(false);
    expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort());
  });
});

describe("reply", () => {
  const usage = { input_tokens: 10, output_tokens: 5 };
  const reply = (stop_reason: string, content: unknown[]) => readClaude({ stop_reason, content, usage, model: "claude-haiku-5-5" } as never);
  test("reads the text after any thinking", () => {
    expect(reply("end_turn", [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: '{"a":1}' }])).toEqual({ text: '{"a":1}', tokens: 15, model: "claude-haiku-5-5" });
  });
  test.each([["refusal", /declined/], ["max_tokens", /cut off/], ["schema_enforcement_failed", /format/], ["something_new", /did not finish/]])("%s is never an answer, even with complete-looking text", (reason, message) => {
    expect(() => reply(reason, [{ type: "text", text: '{"path":"tests/a.py","code":"x"}' }])).toThrow(message);
    try { reply(reason, []); } catch (e) { expect((e as Error).name).toBe("InvalidModelOutput"); }
  });
  test("a reply continued by another model is read whole", () => {
    expect(reply("end_turn", [{ type: "text", text: '{"a":' }, { type: "fallback" }, { type: "text", text: "1}" }]).text).toBe('{"a":1}');
  });
  test("an empty reply is not an answer", () => {
    expect(() => reply("end_turn", [])).toThrow(/empty/);
  });
});

describe("over the network", () => {
  let server: Server;
  afterEach(() => new Promise((done) => server.close(done)));
  async function serve(status: number, body: string, type: string) {
    const seen: { url?: string; key?: unknown; beta?: unknown; body?: Record<string, unknown> } = {};
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c)).on("end", () => {
        Object.assign(seen, { url: req.url, key: req.headers.authorization, beta: req.headers["anthropic-beta"], body: JSON.parse(raw) });
        res.writeHead(status, { "content-type": type }).end(body);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return { seen, cfg: { ...cfg, baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` } };
  }
  test("streams a request and assembles the reply", async () => {
    const events = [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 7, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: '{"add"' } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ":[]}" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 9 } },
      { type: "message_stop" },
    ];
    const s = await serve(200, events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), "text/event-stream");
    expect(await claudeClient(s.cfg, ask, { role: "hard", schema: schemas.TRIAGE_SCHEMA })).toEqual({ text: '{"add":[]}', tokens: 16, model: "claude-sonnet-5-6" });
    expect(s.seen).toMatchObject({ url: "/v1/messages", key: "Bearer sk-test", beta: "server-side-fallback-2026-07-01", body: { stream: true, fallbacks: "default" } });
    expect(s.seen.body).not.toHaveProperty("betas");
  });
  test.each([[429, true], [529, true], [400, false], [401, false]])("a %i is retried: %s", async (status, retried) => {
    const s = await serve(status, JSON.stringify({ type: "error", error: { type: "x", message: "no" } }), "application/json");
    const err = await claudeClient(s.cfg, ask).catch((e) => e);
    expect(isTransientModelError(err)).toBe(retried);
  });
});
