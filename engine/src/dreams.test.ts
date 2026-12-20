import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dreamSettled } from "./dreams.ts";
import { runRole, type Role } from "./roles/runner.ts";
import { handle, type EngineDeps } from "./server.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";
import { Store } from "./store.ts";
import { insideProject, projectReadTools, type ProjectScope } from "./tools/projectFiles.ts";

// A fake dario that plays a scripted conversation: each request gets the next reply.
type Reply = { content: unknown[]; stop_reason?: string };
let script: Reply[] = [];
let requests: { tools?: { name: string }[]; messages: { role: string; content: unknown[] }[] }[] = [];
let fake: ReturnType<typeof Bun.serve>;

beforeAll(() => {
    fake = Bun.serve({
        port: 0,
        async fetch(req) {
            if (new URL(req.url).pathname === "/health") return Response.json({ status: "ok" });
            requests.push(await req.json());
            const next = script.shift() ?? { content: [{ type: "text", text: "out of script" }] };
            return Response.json({ model: "claude-haiku-5-5", stop_reason: next.stop_reason ?? "tool_use", content: next.content, usage: { input_tokens: 100, output_tokens: 10 } });
        },
    });
});
afterAll(() => fake.stop(true));

const reset = (replies: Reply[]) => {
    script = replies;
    requests = [];
};
const baseUrl = () => `http://127.0.0.1:${fake.port}`;
const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

const makeProjectDir = () => {
    const root = mkdtempSync(join(tmpdir(), "heytimothy-project-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "README.md"), "# Bricks\nA store for LEGO sets.\n");
    writeFileSync(join(root, "src", "search.ts"), "export const search = () => 'slow';\n");
    writeFileSync(join(root, ".env"), "SECRET=hunter2\n");
    return root;
};

describe("project tools", () => {
    const root = makeProjectDir();
    const outside = mkdtempSync(join(tmpdir(), "heytimothy-outside-"));
    writeFileSync(join(outside, "private.txt"), "not yours");
    symlinkSync(outside, join(root, "escape"));
    const scope: ProjectScope = { codeFolders: [root], docFolders: [] };
    const tool = (name: string) => projectReadTools.find((t) => t.name === name)!;

    test("reads files inside the project, numbered", async () => {
        expect(await tool("read_file").run({ path: "README.md" }, scope)).toContain("1\t# Bricks");
    });

    test("refuses paths outside the project, symlinks included", async () => {
        await expect(insideProject(scope, outside)).rejects.toThrow("outside");
        await expect(tool("read_file").run({ path: "escape/private.txt" }, scope)).rejects.toThrow("outside");
    });

    test("never reads or lists secret files", async () => {
        await expect(tool("read_file").run({ path: ".env" }, scope)).rejects.toThrow("secrets");
        expect(await tool("list_dir").run({ path: root }, scope)).not.toContain(".env");
    });

    test("searches with ripgrep", async () => {
        const out = await tool("search").run({ pattern: "slow" }, scope);
        expect(out).toContain("search.ts:1:");
        expect(await tool("search").run({ pattern: "hunter2" }, scope)).toBe("No matches.");
    });
});

describe("role runner", () => {
    const store = new Store(":memory:");
    const role: Role<{ n: number }, string> = {
        id: "tester",
        system: "Test.",
        model: "claude-haiku-5-5",
        maxTurns: 3,
        maxTokens: 100,
        tools: [
            { name: "peek", description: "Read", inputSchema: { type: "object" }, readOnly: true, run: async (_i, ctx) => `n=${ctx.n}` },
            { name: "poke", description: "Write", inputSchema: { type: "object" }, readOnly: false, run: async () => "poked" },
        ],
        finish: {
            name: "done",
            description: "Finish",
            inputSchema: { type: "object" },
            parse: (input) => (typeof input.answer === "string" ? { ok: true, result: input.answer } : { ok: false, error: "answer is required" }),
        },
    };

    test("runs tools, offers no write tools to a read-only role, and ends on the finish tool", async () => {
        reset([{ content: [toolUse("a", "peek", {})] }, { content: [toolUse("b", "done", {})] }, { content: [toolUse("c", "done", { answer: "42" })] }]);
        const run = await runRole(role, "Go", { n: 7 }, { baseUrl: baseUrl(), store });
        expect(run.result).toBe("42");
        expect(run.turns).toBe(3);
        expect(requests[0]!.tools!.map((t) => t.name)).toEqual(["peek", "done"]);
        expect(JSON.stringify(requests[1]!.messages.at(-1))).toContain("n=7");
        expect(JSON.stringify(requests[2]!.messages.at(-1))).toContain("answer is required");
        expect(store.llmCallCount()).toBe(3);
    });

    test("a call to a tool the role doesn't have is an error the model sees", async () => {
        reset([{ content: [toolUse("a", "poke", {})] }, { content: [toolUse("b", "done", { answer: "ok" })] }]);
        const run = await runRole(role, "Go", { n: 1 }, { baseUrl: baseUrl(), store });
        expect(run.result).toBe("ok");
        expect(JSON.stringify(requests[1]!.messages.at(-1))).toContain("There is no tool named poke");
    });

    test("stops at the turn budget without a result", async () => {
        reset([{ content: [toolUse("a", "peek", {})] }, { content: [toolUse("b", "peek", {})] }, { content: [toolUse("c", "peek", {})] }]);
        const run = await runRole(role, "Go", { n: 1 }, { baseUrl: baseUrl(), store });
        expect(run.result).toBeNull();
        expect(run.error).toContain("all 3 turns");
        expect(JSON.stringify(requests[1]!.messages.at(-1))).not.toContain("last turn");
        expect(JSON.stringify(requests[2]!.messages.at(-1))).toContain("last turn");
    });
});

describe("projects and dreams over the API", () => {
    let deps: EngineDeps;
    const call = (path: string, init: RequestInit = {}) =>
        handle(new Request(`http://127.0.0.1${path}`, { ...init, headers: { authorization: "Bearer t" } }), deps);

    beforeAll(() => {
        deps = { settings: { ...DEFAULT_SETTINGS, dario: { baseUrl: baseUrl() } }, store: new Store(":memory:"), token: "t" };
    });

    test("creates a project; a friend in two projects is one person", async () => {
        const root = makeProjectDir();
        const res = await call("/projects", { method: "POST", body: JSON.stringify({ name: " BuyAllBricks ", codeFolders: [root, root + "/"], people: ["Moritz"] }) });
        expect(res.status).toBe(201);
        const { project } = (await res.json()) as { project: { id: number; name: string; codeFolders: string[] } };
        expect(project.name).toBe("BuyAllBricks");
        expect(project.codeFolders).toEqual([root]);
        await call("/projects", { method: "POST", body: JSON.stringify({ name: "Olive oil", people: ["moritz", "Lena"] }) });
        const people = deps.store.db.query("SELECT name FROM person ORDER BY id").all() as { name: string }[];
        expect(people.map((p) => p.name)).toEqual(["Moritz", "Lena"]);
    });

    test("refuses a folder that doesn't exist or isn't absolute", async () => {
        expect((await call("/projects", { method: "POST", body: JSON.stringify({ name: "X", codeFolders: ["/no/such/folder"] }) })).status).toBe(400);
        expect((await call("/projects", { method: "POST", body: JSON.stringify({ name: "X", codeFolders: ["relative"] }) })).status).toBe(400);
        expect((await call("/projects", { method: "POST", body: JSON.stringify({ name: "" }) })).status).toBe(400);
    });

    test("a dream reads the project and stores its proposals", async () => {
        const root = makeProjectDir();
        const { project } = (await (await call("/projects", { method: "POST", body: JSON.stringify({ name: "Dreamy", codeFolders: [root] }) })).json()) as { project: { id: number } };
        reset([
            { content: [toolUse("a", "read_file", { path: "README.md" })] },
            {
                content: [
                    toolUse("b", "submit_proposals", {
                        proposals: [{ title: "Faster search", what: "Index sets by name.", why: "src/search.ts says it is slow." }],
                    }),
                ],
            },
        ]);
        const started = await call(`/projects/${project.id}/dreams`, { method: "POST" });
        expect(started.status).toBe(202);
        expect((await call(`/projects/${project.id}/dreams`, { method: "POST" })).status).toBe(409);
        await dreamSettled(project.id);

        const page = (await (await call(`/projects/${project.id}`)).json()) as { proposals: { title: string }[]; dreams: { status: string; turns: number }[] };
        expect(page.proposals.map((p) => p.title)).toEqual(["Faster search"]);
        expect(page.dreams[0]).toMatchObject({ status: "done", turns: 2 });
        expect(JSON.stringify(requests[1]!.messages.at(-1))).toContain("A store for LEGO sets");
    });

    test("a project without folders can't dream", async () => {
        const { project } = (await (await call("/projects", { method: "POST", body: JSON.stringify({ name: "Empty" }) })).json()) as { project: { id: number } };
        const res = await call(`/projects/${project.id}/dreams`, { method: "POST" });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ error: "no_folders" });
    });
});
