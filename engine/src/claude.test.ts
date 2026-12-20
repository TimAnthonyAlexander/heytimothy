import { afterAll, describe, expect, test } from "bun:test";
import { buildRequestBody } from "./claude/request.ts";
import { callClaude } from "./dario.ts";
import { runRole, type Role } from "./roles/runner.ts";
import { Store } from "./store.ts";
import { FakeDario, toolUse } from "./testing/fakeDario.ts";

const dario = new FakeDario();
afterAll(() => dario.stop());

const user = (text: string) => ({ role: "user" as const, content: [{ type: "text" as const, text }] });
const base = { system: "Job.", messages: [user("Hi")], maxTokens: 500, effort: "high" as const };

describe("request body per model", () => {
    test("Opus 5.5 thinks adaptively with a summary, at the effort asked for", () => {
        const { body, thinkingOn } = buildRequestBody({ ...base, model: "claude-opus-5-5", thinking: true });
        expect(thinkingOn).toBe(true);
        expect(body.thinking).toEqual({ type: "adaptive", display: "summarized" });
        expect(body.output_config).toEqual({ effort: "high" });
        expect(body.max_tokens).toBe(1024);
        expect(body.stream).toBe(true);
    });

    test("thinking off takes each model's own off switch", () => {
        expect(buildRequestBody({ ...base, model: "claude-haiku-5-5", thinking: false }).body.thinking).toEqual({ type: "disabled" });
        expect(buildRequestBody({ ...base, model: "claude-sonnet-5-5", thinking: false }).body.thinking).toEqual({ type: "between_tools" });
        // Opus 5.5 can't stop thinking: no switch, low effort, and the call still counts as thinking
        const opus = buildRequestBody({ ...base, model: "claude-opus-5-5", thinking: false });
        expect(opus.body.thinking).toBeUndefined();
        expect(opus.body.output_config).toEqual({ effort: "low" });
        expect(opus.thinkingOn).toBe(true);
    });

    test("effort is clamped to what the model accepts", () => {
        expect(buildRequestBody({ ...base, model: "claude-opus-4-6", thinking: true, effort: "xhigh" }).body.output_config).toEqual({ effort: "high" });
        expect(buildRequestBody({ ...base, model: "claude-haiku-4-5", thinking: true }).body.output_config).toBeUndefined();
    });

    test("a call without thinking carries no thinking from earlier replies", () => {
        const messages = [user("Hi"), { role: "assistant" as const, content: [{ type: "thinking" as const, thinking: "hm", signature: "sig" }, { type: "text" as const, text: "Hello" }] }, user("Again")];
        const off = buildRequestBody({ ...base, messages, model: "claude-haiku-5-5", thinking: false }).body.messages as { content: { type: string }[] }[];
        expect(off[1]!.content.map((b) => b.type)).toEqual(["text"]);
        const on = buildRequestBody({ ...base, messages, model: "claude-haiku-5-5", thinking: true }).body.messages as { content: { type: string }[] }[];
        expect(on[1]!.content.map((b) => b.type)).toEqual(["thinking", "text"]);
    });

    test("every request opens with dario's two passthrough marker blocks", () => {
        const system = buildRequestBody({ ...base, model: "claude-opus-5-5", thinking: true }).body.system as { text: string }[];
        expect(system[0]!.text).toContain("x-anthropic-billing-header:");
        expect(system[1]!.text).toContain("Claude Agent SDK");
        expect(system[2]!.text).toBe("Job.");
    });
});

describe("streaming client", () => {
    const call = (extra: Partial<Parameters<typeof callClaude>[0]> = {}) =>
        callClaude({ baseUrl: dario.url, model: "claude-haiku-5-5", thinking: true, ...base, ...extra });

    test("collects text, signed thinking and tool calls split across deltas", async () => {
        dario.play([{ reply: [{ type: "thinking", thinking: "Let me look.", signature: "sig-1" }, { type: "text", text: "Reading." }, toolUse("t1", "read_file", { path: "README.md" })] }]);
        const reply = await call();
        expect(reply.content).toEqual([
            { type: "thinking", thinking: "Let me look.", signature: "sig-1" },
            { type: "text", text: "Reading." },
            { type: "tool_use", id: "t1", name: "read_file", input: { path: "README.md" } },
        ]);
        expect(reply.stopReason).toBe("tool_use");
        expect(reply.usage).toMatchObject({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 50 });
    });

    test("thinking cut off before its signature is dropped, all of it", async () => {
        dario.play([{ reply: [{ type: "redacted_thinking", data: "x" }, { type: "thinking", thinking: "half" }, { type: "text", text: "ok" }] }]);
        expect((await call()).content).toEqual([{ type: "text", text: "ok" }]);
    });

    test("a tool call cut off at the output limit never comes back", async () => {
        dario.play([{ reply: [toolUse("a", "read_file", { path: "x" }), toolUse("b", "read_file", { path: "y" })], stop_reason: "max_tokens", cutAfterBlock: 1 }]);
        const reply = await call();
        expect(reply.stopReason).toBe("max_tokens");
        expect(reply.content.map((b) => (b.type === "tool_use" ? b.id : b.type))).toEqual(["a"]);
    });

    test("retries an overloaded dario and a stalled stream", async () => {
        dario.play([{ status: 529, message: "Overloaded" }, { stall: true }, { reply: [{ type: "text", text: "made it" }] }]);
        const reply = await call({ stallMs: 200 });
        expect(reply.content).toEqual([{ type: "text", text: "made it" }]);
        expect(dario.requests.length).toBe(3);
    });

    test("refused earlier thinking is dropped once and the call retried", async () => {
        const messages = [user("Hi"), { role: "assistant" as const, content: [{ type: "thinking" as const, thinking: "old", signature: "stale" }, { type: "text" as const, text: "Hello" }] }, user("Again")];
        dario.play([{ status: 400, message: "Invalid signature in thinking block" }, { reply: [{ type: "text", text: "fine" }] }]);
        await call({ messages });
        expect(JSON.stringify(dario.requests[0]!.messages)).toContain("stale");
        expect(JSON.stringify(dario.requests[1]!.messages)).not.toContain("stale");
    });

    test("a plain bad request is not retried", async () => {
        dario.play([{ status: 400, message: "max_tokens too large" }, { reply: [{ type: "text", text: "never" }] }]);
        await expect(call()).rejects.toThrow("max_tokens too large");
        expect(dario.requests.length).toBe(1);
    });
});

describe("role runner keeps its reasoning", () => {
    const role: Role<null, string> = {
        id: "tester",
        system: "Test.",
        model: "claude-opus-5-5",
        effort: "high",
        maxTurns: 4,
        maxTokens: 32_000,
        tools: [{ name: "peek", description: "Read", inputSchema: { type: "object" }, readOnly: true, run: async () => "peeked" }],
        finish: { name: "done", description: "Finish", inputSchema: { type: "object" }, parse: (i) => ({ ok: true, result: String(i.answer) }) },
    };

    test("each reply's signed thinking goes back in the next request, unchanged and in order", async () => {
        dario.play([
            { reply: [{ type: "thinking", thinking: "First I peek.", signature: "s1" }, toolUse("a", "peek", {})] },
            { reply: [{ type: "thinking", thinking: "Now I know.", signature: "s2" }, toolUse("b", "done", { answer: "42" })] },
        ]);
        const run = await runRole(role, "Go", null, { baseUrl: dario.url, store: new Store(":memory:") });
        expect(run.result).toBe("42");
        const second = dario.requests[1]!;
        expect(second.thinking).toEqual({ type: "adaptive", display: "summarized" });
        expect(second.messages[1]!.content[0]).toEqual({ type: "thinking", thinking: "First I peek.", signature: "s1" });
        expect(second.messages[1]!.content[1]).toMatchObject({ type: "tool_use", id: "a" });
        // The transcript keeps the reasoning too
        expect(JSON.stringify(run.transcript)).toContain("Now I know.");
    });

    test("a cut-off reply is told so instead of running half a tool call", async () => {
        dario.play([
            { reply: [toolUse("a", "peek", {})], stop_reason: "max_tokens", cutAfterBlock: 0 },
            { reply: [toolUse("b", "done", { answer: "ok" })] },
        ]);
        const run = await runRole(role, "Go", null, { baseUrl: dario.url, store: new Store(":memory:") });
        expect(run.result).toBe("ok");
        expect(JSON.stringify(dario.requests[1]!.messages.at(-1))).toContain("cut off at the output limit");
    });
});
