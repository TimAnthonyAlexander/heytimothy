import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, type EngineDeps } from "./server.ts";
import { DEFAULT_SETTINGS, loadSettings, SettingsError } from "./settings.ts";
import { Store } from "./store.ts";
import { FakeDario } from "./testing/fakeDario.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "heytimothy-"));

describe("settings", () => {
    test("no file means the defaults: Opus 5.5 at high effort", () => {
        const s = loadSettings(join(tmp(), "settings.json"));
        expect(s).toEqual(DEFAULT_SETTINGS);
        expect(s.models.dreamer).toEqual({ model: "claude-opus-5-5", effort: "high" });
    });

    test("a file overrides only what it sets, and only with valid values", () => {
        const file = join(tmp(), "settings.json");
        writeFileSync(file, JSON.stringify({ models: { dreamer: { model: "claude-haiku-5-5", effort: "ludicrous" }, extra: 1 }, dario: { baseUrl: 42 }, unknown: true }));
        expect(loadSettings(file)).toEqual({
            dario: { baseUrl: "http://localhost:3456" },
            models: { talk: DEFAULT_SETTINGS.models.talk, dreamer: { model: "claude-haiku-5-5", effort: "high" } },
        });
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

describe("server", () => {
    const dario = new FakeDario();
    let deps: EngineDeps;

    beforeAll(() => {
        deps = { settings: { ...DEFAULT_SETTINGS, dario: { baseUrl: dario.url } }, store: new Store(":memory:"), token: "secret" };
    });
    afterAll(() => dario.stop());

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

    test("health reports dario", async () => {
        const res = await call("/health");
        expect(res.status).toBe(200);
        expect(res.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
        expect(await res.json()).toMatchObject({ ok: true, dario: { ok: true, version: "6.30.5" } });
    });

    test("a foreign origin gets no CORS headers", async () => {
        const res = await call("/health", { headers: { origin: "https://evil.example" } });
        expect(res.headers.get("access-control-allow-origin")).toBeNull();
    });

    test("talk thinks with the configured model and answers with text only", async () => {
        dario.play([{ reply: [{ type: "thinking", thinking: "Greet him.", signature: "s" }, { type: "text", text: "Hello from the fake." }] }]);
        const res = await call("/talk", { method: "POST", body: JSON.stringify({ message: "  Hi Timothy  " }) });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ text: "Hello from the fake.", model: "claude-opus-5-5" });
        const sent = dario.requests[0]!;
        expect(sent.thinking).toEqual({ type: "adaptive", display: "summarized" });
        expect(sent.messages[0]!.content[0]).toMatchObject({ text: "Hi Timothy" });
    });

    test("talk without a message is a 400", async () => {
        expect((await call("/talk", { method: "POST", body: JSON.stringify({ message: "   " }) })).status).toBe(400);
        expect((await call("/talk", { method: "POST", body: "not json" })).status).toBe(400);
    });

    test("dario refusing is a 502 and still recorded", async () => {
        const before = deps.store.llmCallCount();
        dario.play([{ status: 400, message: "model not found" }]);
        const res = await call("/talk", { method: "POST", body: JSON.stringify({ message: "Hi" }) });
        expect(res.status).toBe(502);
        expect(deps.store.llmCallCount()).toBe(before + 1);
    });
});
