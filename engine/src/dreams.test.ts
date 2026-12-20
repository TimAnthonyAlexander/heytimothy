import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dreamSettled } from "./dreams.ts";
import { dreamerRole, parseProposal } from "./roles/dreamer.ts";
import { runRole, type Role } from "./roles/runner.ts";
import { handle, type EngineDeps } from "./server.ts";
import { Store } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario, toolUse } from "./testing/fakeDario.ts";
import { insideProject, projectReadTools, type ProjectScope } from "./tools/projectFiles.ts";

const dario = new FakeDario();
afterAll(() => dario.stop());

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

    test("searches with ripgrep, secrets excluded", async () => {
        expect(await tool("search").run({ pattern: "slow" }, scope)).toContain("search.ts:1:");
        expect(await tool("search").run({ pattern: "hunter2" }, scope)).toBe("No matches.");
    });
});

describe("role runner", () => {
    const store = new Store(":memory:");
    const role: Role<{ n: number }, string> = {
        id: "tester",
        system: "Test.",
        model: "claude-haiku-5-5",
        effort: "high",
        maxTurns: 3,
        maxTokens: 2000,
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
    const run = (n: number) => runRole(role, "Go", { n }, { baseUrl: dario.url, store });

    test("runs tools, offers no write tools to a read-only role, and ends on the finish tool", async () => {
        dario.play([{ reply: [toolUse("a", "peek", {})] }, { reply: [toolUse("b", "done", {})] }, { reply: [toolUse("c", "done", { answer: "42" })] }]);
        const out = await run(7);
        expect(out.result).toBe("42");
        expect(out.turns).toBe(3);
        expect(dario.requests[0]!.tools!.map((t) => t.name)).toEqual(["peek", "done"]);
        expect(JSON.stringify(dario.requests[1]!.messages.at(-1))).toContain("n=7");
        expect(JSON.stringify(dario.requests[2]!.messages.at(-1))).toContain("answer is required");
    });

    test("a call to a tool the role doesn't have is an error the model sees", async () => {
        dario.play([{ reply: [toolUse("a", "poke", {})] }, { reply: [toolUse("b", "done", { answer: "ok" })] }]);
        expect((await run(1)).result).toBe("ok");
        expect(JSON.stringify(dario.requests[1]!.messages.at(-1))).toContain("There is no tool named poke");
    });

    test("stops at the turn budget, warning before the last turn", async () => {
        dario.play([{ reply: [toolUse("a", "peek", {})] }, { reply: [toolUse("b", "peek", {})] }, { reply: [toolUse("c", "peek", {})] }]);
        const out = await run(1);
        expect(out.result).toBeNull();
        expect(out.error).toContain("all 3 turns");
        expect(JSON.stringify(dario.requests[1]!.messages.at(-1))).not.toContain("last turn");
        expect(JSON.stringify(dario.requests[2]!.messages.at(-1))).toContain("last turn");
    });

    test("a hand-in that fails on the last turn gets up to two more turns to fix it", async () => {
        dario.play([
            { reply: [toolUse("a", "peek", {})] },
            { reply: [toolUse("b", "peek", {})] },
            { reply: [toolUse("c", "done", {})] },
            { reply: [toolUse("d", "done", { answer: "fixed" })] },
        ]);
        const out = await run(1);
        expect(out.result).toBe("fixed");
        expect(out.turns).toBe(4);
        expect(JSON.stringify(dario.requests[3]!.messages.at(-1))).toContain("call done again");

        dario.play([{ reply: [toolUse("a", "peek", {})] }, { reply: [toolUse("b", "peek", {})] }, ...[1, 2, 3].map((i) => ({ reply: [toolUse(`f${i}`, "done", {})] }))]);
        const given = await run(1);
        expect(given.result).toBeNull();
        expect(given.turns).toBe(5);
    });
});

describe("proposals from the dreamer", () => {
    const base = { what: "W", why: "Y", kind: "fix", size: "S" };

    test("a title a little over 80 characters is fine; a far longer one is refused, saying exactly why", () => {
        expect(parseProposal({ ...base, title: "x".repeat(84) }, "Proposal 3").ok).toBe(true);
        expect(parseProposal({ ...base, title: "x".repeat(130), size: "XL" }, "Proposal 3")).toEqual({
            ok: false,
            error: "Proposal 3: its title is 130 characters (keep it under 80); size must be one of XS, S, M, L.",
        });
    });

    test("every bad proposal is named in one go", () => {
        const out = dreamerRole({ model: "m", effort: "low" }).finish.parse({ proposals: [{ ...base, title: "Ok" }, { ...base }, { ...base, title: "T", kind: "x" }] });
        expect(out).toEqual({ ok: false, error: "Proposal 2: it has no title.\nProposal 3: kind must be one of fix, feature, business." });
    });
});

describe("projects and dreams over the API", () => {
    let deps: EngineDeps;
    const call = (path: string, init: RequestInit = {}) => handle(new Request(`http://127.0.0.1${path}`, { ...init, headers: { authorization: "Bearer t" } }), deps);
    const create = async (body: unknown) => (await (await call("/projects", { method: "POST", body: JSON.stringify(body) })).json()) as { project: { id: number } };

    beforeAll(() => {
        deps = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "medium" } } });
    });

    test("edits a project: name, folders and people are replaced; delete removes it", async () => {
        const root = makeProjectDir();
        const { project } = await create({ name: "Old", codeFolders: [root], people: ["Moritz"] });
        const res = await call(`/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ name: "New", people: ["Lena"] }) });
        expect(res.status).toBe(200);
        expect(((await res.json()) as { project: unknown }).project).toMatchObject({ name: "New", codeFolders: [root], people: ["Lena"] });
        expect((await call(`/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ codeFolders: ["/nope"] }) })).status).toBe(400);
        expect((await call(`/projects/${project.id}`, { method: "DELETE" })).status).toBe(200);
        expect((await call(`/projects/${project.id}`)).status).toBe(404);
    });

    test("a project's own settings over the API, and the dream uses them", async () => {
        const { project } = await create({ name: "Tuned", codeFolders: [makeProjectDir()] });
        const put = await call(`/projects/${project.id}/settings`, { method: "PUT", body: JSON.stringify({ path: "models.dreamer.effort", value: "low" }) });
        expect(put.status).toBe(200);
        expect((await call(`/projects/${project.id}/settings`, { method: "PUT", body: JSON.stringify({ path: "dario.baseUrl", value: "http://x" }) })).status).toBe(400);
        dario.play([{ reply: [toolUse("a", "submit_proposals", { proposals: [{ title: "T", what: "W", why: "Y", kind: "fix", size: "XS" }] })] }]);
        await call(`/projects/${project.id}/dreams`, { method: "POST" });
        await dreamSettled(project.id);
        expect(dario.requests[0]).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low" } });
    });

    test("creates a project; a friend in two projects is one person", async () => {
        const root = makeProjectDir();
        const res = await call("/projects", { method: "POST", body: JSON.stringify({ name: " BuyAllBricks ", codeFolders: [root, root + "/"], people: ["Moritz"] }) });
        expect(res.status).toBe(201);
        const { project } = (await res.json()) as { project: { name: string; codeFolders: string[] } };
        expect(project.name).toBe("BuyAllBricks");
        expect(project.codeFolders).toEqual([root]);
        await create({ name: "Olive oil", people: ["moritz", "Lena"] });
        const people = deps.store.db.query("SELECT name FROM person ORDER BY id").all() as { name: string }[];
        expect(people.map((p) => p.name)).toEqual(["Moritz", "Lena"]);
    });

    test("refuses a folder that doesn't exist or isn't absolute", async () => {
        expect((await call("/projects", { method: "POST", body: JSON.stringify({ name: "X", codeFolders: ["/no/such/folder"] }) })).status).toBe(400);
        expect((await call("/projects", { method: "POST", body: JSON.stringify({ name: "X", codeFolders: ["relative"] }) })).status).toBe(400);
        expect((await call("/projects", { method: "POST", body: JSON.stringify({ name: "" }) })).status).toBe(400);
    });

    test("a dream thinks on the configured model, reads the project and stores proposals and transcript", async () => {
        const { project } = await create({ name: "Dreamy", codeFolders: [makeProjectDir()] });
        dario.play([
            { reply: [{ type: "thinking", thinking: "README first.", signature: "s1" }, toolUse("a", "read_file", { path: "README.md" })] },
            { reply: [toolUse("b", "submit_proposals", { proposals: [{ title: "Faster search", what: "Index sets by name.", why: "src/search.ts says it is slow.", kind: "feature", size: "S", urgent: false }] })] },
        ]);
        expect((await call(`/projects/${project.id}/dreams`, { method: "POST" })).status).toBe(202);
        expect((await call(`/projects/${project.id}/dreams`, { method: "POST" })).status).toBe(409);
        await dreamSettled(project.id);

        const page = (await (await call(`/projects/${project.id}`)).json()) as { proposals: { title: string }[]; dreams: { id: number; status: string; turns: number }[] };
        expect(page.proposals.map((p) => p.title)).toEqual(["Faster search"]);
        expect(page.dreams[0]).toMatchObject({ status: "done", turns: 2 });
        expect(dario.requests[0]).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "medium" } });
        expect(JSON.stringify(dario.requests[1]!.messages)).toContain("A store for LEGO sets");
        expect(JSON.stringify(deps.store.dreamTranscript(page.dreams[0]!.id))).toContain("README first.");
    });

    test("rework: the owner's feedback goes to the reviser, which rewrites the proposal; the decision stays", async () => {
        const { project } = await create({ name: "Reworked", codeFolders: [makeProjectDir()] });
        const run = deps.store.startDreamRun(project.id);
        deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: [{ title: "Offline mode", what: "Build it.", why: "A plan says so.", kind: "feature", size: "M", urgent: false }] });
        const proposal = deps.store.proposals(project.id)[0]!;
        deps.store.decide(proposal.id, "go", "you");
        const rework = (feedback: string) => call(`/proposals/${proposal.id}/rework`, { method: "POST", body: JSON.stringify({ feedback }) });

        dario.play([
            { reply: [toolUse("a", "read_file", { path: "src/search.ts" })] },
            { reply: [toolUse("b", "submit_proposal", { title: "Faster search", what: "Index sets by name.", why: "src/search.ts is slow.", kind: "feature", size: "S" })] },
        ]);
        const res = await rework("Offline mode exists. Make it about search instead.");
        expect(res.status).toBe(200);
        expect(((await res.json()) as { proposal: unknown }).proposal).toMatchObject({ id: proposal.id, title: "Faster search", size: "S", status: "go" });
        expect(JSON.stringify(dario.requests[0]!.messages)).toContain("Offline mode exists. Make it about search instead.");
        expect(JSON.stringify(dario.requests[0]!.messages)).toContain("Build it.");

        expect((await rework("  ")).status).toBe(400);
        dario.play([{ reply: [{ type: "text", text: "no" }] }, { reply: [{ type: "text", text: "no" }] }]);
        const failed = await rework("Try again.");
        expect(failed.status).toBe(502);
        expect(deps.store.getProposal(proposal.id)!.title).toBe("Faster search");
    });

    test("a project without folders can't dream", async () => {
        const { project } = await create({ name: "Empty" });
        const res = await call(`/projects/${project.id}/dreams`, { method: "POST" });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ error: "no_folders" });
    });
});
