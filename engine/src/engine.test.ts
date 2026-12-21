import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, type EngineDeps } from "./server.ts";
import { SettingsError, SettingsService } from "./settings.ts";
import { Store } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario } from "./testing/fakeDario.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "heytimothy-"));

describe("settings", () => {
    test("no file means the defaults: Opus 5.5 at high effort", () => {
        const s = new SettingsService(join(tmp(), "settings.json"), new Store(":memory:")).effective();
        expect(s.models.dreamer).toEqual({ model: "claude-opus-5-5", effort: "high" });
        expect(s.models.talk).toEqual({ model: "claude-opus-5-5", effort: "high" });
        expect(s.dario.baseUrl).toBe("http://localhost:3456");
    });

    test("the file sets central values; unknown keys and invalid values are ignored", () => {
        const { config } = testDeps({ models: { dreamer: { model: "claude-haiku-5-5", effort: "ludicrous" }, extra: 1 }, dario: { baseUrl: 42 }, unknown: true });
        expect(config.effective().models.dreamer).toEqual({ model: "claude-haiku-5-5", effort: "high" });
        expect(config.effective().dario.baseUrl).toBe("http://localhost:3456");
        expect(config.describe().find((s) => s.path === "models.dreamer.model")).toMatchObject({ value: "claude-haiku-5-5", origin: "central" });
        expect(config.describe().find((s) => s.path === "models.dreamer.effort")).toMatchObject({ value: "high", origin: "default" });
    });

    test("broken JSON is an error naming the file", () => {
        const file = join(tmp(), "settings.json");
        writeFileSync(file, "{ nope");
        expect(() => new SettingsService(file, new Store(":memory:"))).toThrow(SettingsError);
    });

    test("a central change is written to the file, only what differs from the default", () => {
        const { config, settingsFile } = testDeps();
        config.setCentral("models.dreamer.effort", "max");
        config.setCentral("models.talk.model", "claude-opus-5-5");
        expect(JSON.parse(readFileSync(settingsFile, "utf8"))).toEqual({ models: { dreamer: { effort: "max" } } });
        config.setCentral("models.dreamer.effort", null);
        expect(JSON.parse(readFileSync(settingsFile, "utf8"))).toEqual({});
        expect(() => config.setCentral("models.dreamer.effort", "ludicrous")).toThrow("must be one of");
        expect(() => config.setCentral("no.such", 1)).toThrow(SettingsError);
    });

    test("a project's own value wins over the central one, and can be taken back", () => {
        const { config, store } = testDeps({ models: { dreamer: { model: "claude-sonnet-5-5" } } });
        const p = store.createProject({ name: "P", codeFolders: [], docFolders: [], people: [] });
        config.setForProject(p.id, "models.dreamer.model", "claude-haiku-5-5");
        expect(config.effective(p.id).models.dreamer.model).toBe("claude-haiku-5-5");
        expect(config.effective().models.dreamer.model).toBe("claude-sonnet-5-5");
        expect(config.describe(p.id).find((s) => s.path === "models.dreamer.model")).toMatchObject({ origin: "project", inherited: "claude-sonnet-5-5" });
        config.setForProject(p.id, "models.dreamer.model", null);
        expect(config.effective(p.id).models.dreamer.model).toBe("claude-sonnet-5-5");
    });

    test("only per-project settings can be set per project", () => {
        const { config, store } = testDeps();
        const p = store.createProject({ name: "P", codeFolders: [], docFolders: [], people: [] });
        expect(() => config.setForProject(p.id, "dario.baseUrl", "http://x")).toThrow("per project");
        expect(config.describe(p.id).every((s) => s.perProject)).toBe(true);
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
        deps = testDeps({ dario: { baseUrl: dario.url } }, "secret");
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
        const { conversation } = (await res.json()) as { conversation: { messages: { role: string; text: string }[] } };
        expect(conversation.messages.map((m) => [m.role, m.text])).toEqual([
            ["you", "Hi Timothy"],
            ["timothy", "Hello from the fake."],
        ]);
        const sent = dario.requests[0]!;
        expect(sent.model).toBe("claude-opus-5-5");
        expect(sent.thinking).toEqual({ type: "adaptive", display: "summarized" });
        expect(sent.messages[0]!.content[1]).toMatchObject({ text: "Hi Timothy" });
    });

    test("talk without a message is a 400", async () => {
        expect((await call("/talk", { method: "POST", body: JSON.stringify({ message: "   " }) })).status).toBe(400);
        expect((await call("/talk", { method: "POST", body: "not json" })).status).toBe(400);
    });

    test("settings over the API: read, change, refuse bad values", async () => {
        type Listed = { settings: { path: string; value: unknown; origin: string; section: string }[]; sections: { id: string; title: string; intro: string }[] };
        const effort = (body: Listed) => body.settings.find((s) => s.path === "models.talk.effort");
        const listed = (await (await call("/settings")).json()) as Listed;
        expect(effort(listed)).toMatchObject({ value: "high", origin: "default", section: "models" });
        // The page's sections come along, in order, each with its sentence
        expect(listed.sections[0]).toMatchObject({ id: "on-his-own", title: "Working on his own" });
        expect(listed.sections.every((s) => s.intro.length > 0)).toBe(true);
        const changed = await call("/settings", { method: "PUT", body: JSON.stringify({ path: "models.talk.effort", value: "medium" }) });
        expect(effort((await changed.json()) as Listed)).toMatchObject({ value: "medium", origin: "central" });
        expect((await call("/settings", { method: "PUT", body: JSON.stringify({ path: "models.talk.effort", value: 3 }) })).status).toBe(400);
        await call("/settings", { method: "PUT", body: JSON.stringify({ path: "models.talk.effort", value: null }) });
    });

    test("dario refusing is recorded and kept as a failed reply", async () => {
        const before = deps.store.llmCallCount();
        dario.play([{ status: 400, message: "model not found" }]);
        const res = await call("/talk", { method: "POST", body: JSON.stringify({ message: "Hi" }) });
        expect(res.status).toBe(200);
        const { conversation } = (await res.json()) as { conversation: { messages: { text: string; error: string | null }[] } };
        expect(conversation.messages.at(-1)).toMatchObject({ text: "", error: "model not found" });
        expect(deps.store.llmCallCount()).toBe(before + 1);
    });
});
