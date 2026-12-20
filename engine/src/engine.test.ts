import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildRequestBody } from "./dario.ts";
import { handle, type EngineDeps } from "./server.ts";
import { DEFAULT_SETTINGS, loadSettings, SettingsError, type Settings } from "./settings.ts";
import { Store } from "./store.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "heytimothy-"));

describe("settings", () => {
    test("no file means the defaults", () => {
        expect(loadSettings(join(tmp(), "settings.json"))).toEqual(DEFAULT_SETTINGS);
    });

    test("a file overrides only what it sets, and only with the right type", () => {
        const file = join(tmp(), "settings.json");
        writeFileSync(file, JSON.stringify({ models: { thin: "claude-sonnet-5-5", extra: 1 }, dario: { baseUrl: 42 }, unknown: true }));
        expect(loadSettings(file)).toEqual({ dario: { baseUrl: "http://localhost:3456" }, models: { thin: "claude-sonnet-5-5", dreamer: "claude-haiku-5-5" } });
    });

    test("broken JSON is an error naming the file", () => {
        const file = join(tmp(), "settings.json");
        writeFileSync(file, "{ nope");
        expect(() => loadSettings(file)).toThrow(SettingsError);
    });
});

describe("store", () => {
    test("migrates a fresh database and records calls", () => {
        const store = new Store(join(tmp(), "a.db"));
        expect(store.llmCallCount()).toBe(0);
        store.recordLlmCall({ purpose: "talk", model: "m", inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 5, ok: true });
        expect(store.llmCallCount()).toBe(1);
        store.close();
    });

    test("reopening keeps the data and runs no migration twice", () => {
        const file = join(tmp(), "b.db");
        const first = new Store(file);
        first.recordLlmCall({ purpose: "talk", model: "m", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 0, ok: false });
        first.close();
        const second = new Store(file);
        expect(second.llmCallCount()).toBe(1);
        second.close();
    });
});

describe("dario request", () => {
    test("opens with the two passthrough marker blocks", () => {
        const body = buildRequestBody({ baseUrl: "x", model: "claude-haiku-5-5", system: "Job.", messages: [{ role: "user", content: [{ type: "text", text: "Hi" }] }], maxTokens: 10 });
        expect(body.system[0]!.text).toContain("x-anthropic-billing-header:");
        expect(body.system[1]!.text).toContain("Claude Agent SDK");
        expect(body.system[2]!.text).toBe("Job.");
        expect(body.thinking).toEqual({ type: "disabled" });
    });
});

describe("server", () => {
    let fakeDario: ReturnType<typeof Bun.serve>;
    let lastBody: { model?: string; messages?: { content: { text: string }[] }[] } = {};
    let deps: EngineDeps;

    beforeAll(() => {
        fakeDario = Bun.serve({
            port: 0,
            async fetch(req) {
                const { pathname } = new URL(req.url);
                if (pathname === "/health") return Response.json({ status: "ok", version: "6.30.5" });
                lastBody = await req.json();
                return Response.json({
                    model: lastBody.model,
                    stop_reason: "end_turn",
                    content: [{ type: "text", text: "Hello from the fake." }],
                    usage: { input_tokens: 12, output_tokens: 5 },
                });
            },
        });
        const settings: Settings = { ...DEFAULT_SETTINGS, dario: { baseUrl: `http://127.0.0.1:${fakeDario.port}` } };
        deps = { settings, store: new Store(":memory:"), token: "secret" };
    });

    afterAll(() => fakeDario.stop(true));

    const call = (path: string, init: RequestInit & { auth?: string } = {}) =>
        handle(
            new Request(`http://127.0.0.1${path}`, {
                ...init,
                headers: { authorization: init.auth ?? "Bearer secret", origin: "tauri://localhost", ...(init.headers ?? {}) },
            }),
            deps,
        );

    test("refuses a missing or wrong token", async () => {
        expect((await call("/health", { auth: "" })).status).toBe(401);
        expect((await call("/health", { auth: "Bearer nope" })).status).toBe(401);
    });

    test("health reports dario and the call count", async () => {
        const res = await call("/health");
        expect(res.status).toBe(200);
        expect(res.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
        const body = (await res.json()) as { ok: boolean; dario: { ok: boolean; version: string } };
        expect(body.ok).toBe(true);
        expect(body.dario).toEqual({ ok: true, version: "6.30.5", detail: undefined } as never);
    });

    test("a foreign origin gets no CORS headers", async () => {
        const res = await call("/health", { headers: { origin: "https://evil.example" } });
        expect(res.headers.get("access-control-allow-origin")).toBeNull();
    });

    test("talk sends the message to the thin model and records the call", async () => {
        const before = deps.store.llmCallCount();
        const res = await call("/talk", { method: "POST", body: JSON.stringify({ message: "  Hi Timothy  " }) });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ text: "Hello from the fake.", model: "claude-haiku-5-5", usage: { inputTokens: 12, outputTokens: 5 } });
        expect(lastBody.messages?.[0]?.content[0]?.text).toBe("Hi Timothy");
        expect(deps.store.llmCallCount()).toBe(before + 1);
    });

    test("talk without a message is a 400", async () => {
        expect((await call("/talk", { method: "POST", body: JSON.stringify({ message: "   " }) })).status).toBe(400);
        expect((await call("/talk", { method: "POST", body: "not json" })).status).toBe(400);
    });

    test("dario down is a 502 and still recorded", async () => {
        const down: EngineDeps = { ...deps, settings: { ...deps.settings, dario: { baseUrl: "http://127.0.0.1:1" } } };
        const before = down.store.llmCallCount();
        const res = await handle(
            new Request("http://127.0.0.1/talk", { method: "POST", headers: { authorization: "Bearer secret" }, body: JSON.stringify({ message: "Hi" }) }),
            down,
        );
        expect(res.status).toBe(502);
        expect(down.store.llmCallCount()).toBe(before + 1);
    });
});
