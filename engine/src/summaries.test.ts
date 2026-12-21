import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dreamerPrompt } from "./roles/dreamer.ts";
import { reviserPrompt } from "./roles/reviser.ts";
import { handle, type EngineDeps } from "./server.ts";
import type { Project } from "./store.ts";
import { centralFiles, CHECK_EVERY_MS, REWRITE_GAP_MS, Summaries } from "./summaries.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario, toolUse, type FakeStep } from "./testing/fakeDario.ts";

const dario = new FakeDario();
afterAll(() => dario.stop());

const MIN = 60_000;

/** A code folder and a document folder, as a small real project has them */
function makeProject() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "heytimothy-summary-")));
    const code = join(root, "bab");
    const docs = join(root, "docs");
    mkdirSync(join(code, "src"), { recursive: true });
    mkdirSync(join(code, "node_modules"));
    mkdirSync(join(docs, "old"), { recursive: true });
    writeFileSync(join(code, "CLAUDE.md"), "# BuyAllBricks\nA price comparison for LEGO sets. Laravel API, React frontend.\n" + "x".repeat(20_000));
    writeFileSync(join(code, "README.md"), "# bab\nRun `composer install`.\n");
    writeFileSync(join(code, "composer.json"), '{ "name": "bab/api", "require": { "laravel/framework": "^12" } }\n');
    writeFileSync(join(code, "package.json"), '{ "name": "bab-web", "dependencies": { "react": "^19" } }\n');
    writeFileSync(join(code, ".env"), "SECRET=hunter2\n");
    writeFileSync(join(code, "src", "search.ts"), "export const search = () => 'slow';\n");
    writeFileSync(join(docs, "plan.md"), "# Plan\nAffiliate links pay per sale.\n");
    writeFileSync(join(docs, "zzz-notes.md"), "Random notes.\n");
    writeFileSync(join(docs, "aaa-meeting.md"), "Meeting.\n");
    writeFileSync(join(docs, "budget.xlsx"), "binary\0stuff");
    writeFileSync(join(docs, "old", "ancient.md"), "Long ago.\n");
    return { code, docs };
}

const summaryStep = (gist = "A price comparison for LEGO sets.", summary = "BuyAllBricks compares LEGO prices across shops. It runs on Laravel and React."): FakeStep => ({
    reply: [toolUse("s", "submit_summary", { gist, summary })],
});

let deps: EngineDeps & { settingsFile: string };
let paused = false;
let dirs: ReturnType<typeof makeProject>;
let project: Project;
const T0 = new Date("2027-01-04T10:00:00Z");
const after = (ms: number) => new Date(T0.getTime() + ms);

beforeEach(() => {
    const base = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-sonnet-5-5" } } });
    paused = false;
    deps = { ...base, summaries: new Summaries(base.store, base.config, () => paused) };
    dirs = makeProject();
    project = deps.store.createProject({ name: "BuyAllBricks", codeFolders: [dirs.code], docFolders: [dirs.docs], people: ["Simon H"] });
    dario.play([]);
});

const call = async (method: string, path: string, body?: unknown) => {
    const res = await handle(new Request(`http://127.0.0.1${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }), deps);
    return { status: res.status, body: (await res.json()) as Record<string, any> };
};

/** Checks at `at` and waits for a summary it queued */
const check = async (at: Date, force = false) => {
    const queued = await deps.summaries.check(project.id, { at, force });
    await deps.summaries.settled();
    return queued;
};

const prompt = (i: number) => (dario.requests[i]!.messages[0]!.content[0] as { text: string }).text;

describe("the central files", () => {
    test("agent notes, README and manifests from code folders; names and the start of a few main docs from document folders", async () => {
        const g = await centralFiles(project);
        const read = g.files.map((f) => f.path.replace(/^.*\/(bab|docs)\//, "$1/"));
        expect(read).toEqual(["bab/CLAUDE.md", "bab/README.md", "bab/package.json", "bab/composer.json", "docs/plan.md", "docs/aaa-meeting.md", "docs/zzz-notes.md"]);
        // Only the start of a long file
        const notes = g.files[0]!;
        expect(notes.cut).toBe(true);
        expect(notes.text.length).toBe(12_000);
        // Never secrets, code, dependency folders or binaries
        expect(JSON.stringify(g)).not.toContain("hunter2");
        expect(JSON.stringify(g)).not.toContain("slow");
        const codeTop = g.listings.find((l) => l.kind === "code")!.names;
        expect(codeTop).toContain("src/");
        expect(codeTop).not.toContain("node_modules/");
        expect(codeTop).not.toContain(".env");
        expect(g.listings.find((l) => l.kind === "docs")!.names).toEqual(["old/", "aaa-meeting.md", "budget.xlsx", "plan.md", "zzz-notes.md"]);
    });

    test("the hash changes with a central file or a document's name, not with code", async () => {
        const first = (await centralFiles(project)).hash;
        writeFileSync(join(dirs.code, "src", "search.ts"), "export const search = () => 'fast';\n");
        writeFileSync(join(dirs.code, "extra.ts"), "export {};\n");
        expect((await centralFiles(project)).hash).toBe(first);
        writeFileSync(join(dirs.code, "README.md"), "# bab\nNow with Docker.\n");
        const second = (await centralFiles(project)).hash;
        expect(second).not.toBe(first);
        writeFileSync(join(dirs.docs, "pricing.pdf"), "pdf");
        expect((await centralFiles(project)).hash).not.toBe(second);
    });
});

describe("writing a summary", () => {
    test("a project without one gets one, from the dreamer's model at low effort, recorded as a summary call", async () => {
        dario.play([summaryStep()]);
        expect(await check(T0)).toBe(true);
        const s = deps.store.projectSummary(project.id)!;
        expect(s.gist).toBe("A price comparison for LEGO sets.");
        expect(s.summary).toContain("Laravel");
        expect(s.writtenAt).toBe(T0.toISOString());
        expect(s.model).toBe("claude-sonnet-5-5");
        const req = dario.requests[0]!;
        expect(req.model).toBe("claude-sonnet-5-5");
        expect(req.output_config?.effort).toBe("low");
        expect(req.tools!.map((t) => t.name).sort()).toEqual(["list_dir", "list_folders", "read_file", "submit_summary"]);
        expect(prompt(0)).toContain("A price comparison for LEGO sets. Laravel API");
        expect(prompt(0)).toContain("laravel/framework");
        expect(prompt(0)).toContain("Affiliate links pay per sale.");
        expect(prompt(0)).toContain("People: Simon H");
        const purposes = deps.store.db.query("SELECT purpose FROM llm_call").all() as { purpose: string }[];
        expect(purposes).toEqual([{ purpose: "summary" }]);
    });

    test("its own model setting wins over the dreamer's", async () => {
        deps.config.setForProject(project.id, "models.summary.model", "claude-haiku-5-5");
        dario.play([summaryStep()]);
        await check(T0);
        expect(dario.requests[0]!.model).toBe("claude-haiku-5-5");
    });

    test("unchanged files: no rewrite; a changed central file: rewritten, but at most every few hours", async () => {
        dario.play([summaryStep()]);
        await check(T0);
        expect(dario.requests).toHaveLength(1);

        // Checked again only after a while, and then nothing to do
        expect(await check(after(5 * MIN))).toBe(false);
        expect(await check(after(CHECK_EVERY_MS + MIN))).toBe(false);
        writeFileSync(join(dirs.code, "src", "search.ts"), "export const search = () => 'fast';\n");
        expect(await check(after(REWRITE_GAP_MS + MIN))).toBe(false);
        expect(dario.requests).toHaveLength(1);

        // A central file changed: not right after the last summary, but once the gap is over
        writeFileSync(join(dirs.code, "CLAUDE.md"), "# BuyAllBricks\nNow also sells used sets.\n");
        dario.play([summaryStep("A store for new and used LEGO sets.")]);
        expect(await check(after(REWRITE_GAP_MS + CHECK_EVERY_MS + 2 * MIN))).toBe(true);
        expect(prompt(0)).toContain("Now also sells used sets.");
        expect(deps.store.projectSummary(project.id)!.gist).toBe("A store for new and used LEGO sets.");
    });

    test("a changed file soon after a summary waits for the gap", async () => {
        dario.play([summaryStep()]);
        await check(T0);
        writeFileSync(join(dirs.code, "README.md"), "# bab\nChanged.\n");
        dario.play([summaryStep()]);
        expect(await check(after(CHECK_EVERY_MS + MIN))).toBe(false);
        expect(dario.requests).toHaveLength(0);
    });

    test("never for a project that's off, nor while paused unless you asked", async () => {
        deps.store.setProjectOff(project.id, true);
        await deps.summaries.tick(T0);
        expect(await check(T0, true)).toBe(false);
        expect(dario.requests).toHaveLength(0);

        deps.store.setProjectOff(project.id, false);
        paused = true;
        expect(await check(after(CHECK_EVERY_MS + MIN))).toBe(false);
        expect(dario.requests).toHaveLength(0);
    });

    test("the tick writes summaries for projects nobody opened, one at a time", async () => {
        const other = makeProject();
        const second = deps.store.createProject({ name: "Ollie", codeFolders: [other.code], docFolders: [], people: [] });
        dario.play([summaryStep("First."), summaryStep("Second.")]);
        await deps.summaries.tick(T0);
        // Only one queued; the other waits for a later tick
        expect(deps.summaries.view(project.id).writing).toBe(true);
        expect(deps.summaries.view(second.id).writing).toBe(false);
        await deps.summaries.tick(after(MIN));
        expect(deps.summaries.view(second.id).writing).toBe(false);
        await deps.summaries.settled();
        expect(deps.store.projectSummary(project.id)!.gist).toBe("First.");
        expect(deps.store.projectSummary(second.id)).toBeNull();
        await deps.summaries.tick(after(2 * MIN));
        await deps.summaries.settled();
        expect(deps.store.projectSummary(second.id)!.gist).toBe("Second.");
        expect(dario.requests).toHaveLength(2);
        // Nothing more to do, however often it ticks
        await deps.summaries.tick(after(3 * MIN));
        await deps.summaries.tick(after(CHECK_EVERY_MS + 4 * MIN));
        await deps.summaries.settled();
        expect(dario.requests).toHaveLength(2);
    });

    test("a failed summary isn't tried again for the same files within the hour", async () => {
        dario.play([{ status: 500, message: "down" }]);
        expect(await check(T0)).toBe(true);
        expect(deps.store.projectSummary(project.id)).toBeNull();
        dario.play([summaryStep()]);
        expect(await check(after(CHECK_EVERY_MS + MIN))).toBe(false);
        expect(dario.requests).toHaveLength(0);
        expect(await check(after(61 * MIN))).toBe(true);
        expect(deps.store.projectSummary(project.id)!.summary).toContain("Laravel");
    });
});

describe("the owner's notes", () => {
    test("are kept apart, make the summary be written again with them, and are never rewritten", async () => {
        dario.play([summaryStep()]);
        await check(T0);

        dario.play([summaryStep("A price comparison for LEGO sets, run with Simon H.", "BuyAllBricks is a price comparison; it earns from ads, not affiliate links.")]);
        const put = await call("PUT", `/projects/${project.id}/notes`, { notes: "  It earns from ads, not affiliate links.  " });
        expect(put.status).toBe(200);
        expect(put.body.summary.ownerNotes).toBe("It earns from ads, not affiliate links.");
        await deps.summaries.settled();
        expect(prompt(0)).toContain("The owner's notes (his words; they are true and win):\nIt earns from ads, not affiliate links.");
        const s = deps.store.projectSummary(project.id)!;
        expect(s.ownerNotes).toBe("It earns from ads, not affiliate links.");
        expect(s.writtenWithNotes).toBe(s.ownerNotes);
        expect(s.summary).toContain("ads");

        // The page gets both
        const page = await call("GET", `/projects/${project.id}`);
        expect(page.body.summary).toMatchObject({ gist: "A price comparison for LEGO sets, run with Simon H.", ownerNotes: "It earns from ads, not affiliate links.", writing: false });
        expect(dario.requests).toHaveLength(1);
    });

    test("notes that are too long are refused", async () => {
        expect((await call("PUT", `/projects/${project.id}/notes`, { notes: "x".repeat(4001) })).status).toBe(400);
    });

    test("go to the dreamer and the reviser next to the summary", async () => {
        deps.store.saveSummary(project.id, { summary: "BuyAllBricks compares LEGO prices.", gist: "LEGO prices.", filesHash: "h", writtenWithNotes: "", model: "m" });
        deps.store.setOwnerNotes(project.id, "No affiliate links, ever.");
        const s = deps.store.projectSummary(project.id);
        const dream = dreamerPrompt({ project, earlierTitles: [], summary: s });
        expect(dream).toContain("BuyAllBricks compares LEGO prices.");
        expect(dream).toContain("The owner's notes about the project (his own words; they are true and win over anything else here):\nNo affiliate links, ever.");
        const proposal = { id: 1, projectId: project.id, dreamRunId: 1, title: "T", what: "W", why: "Y", kind: "feature", size: "S", urgent: false, status: "open", deferrals: 0, decidedAt: null, decidedBy: null, createdAt: "" } as const;
        const revise = reviserPrompt(project, proposal, "smaller", s);
        expect(revise).toContain("BuyAllBricks compares LEGO prices.");
        expect(revise).toContain("No affiliate links, ever.");
    });
});

describe("Talk", () => {
    const tools = (...uses: ReturnType<typeof toolUse>[]): FakeStep => ({ reply: uses });
    const results = (i: number) => dario.requests[i]!.messages.at(-1)!.content.filter((b) => b.type === "tool_result") as { content: string }[];

    test("list_projects gives the gist and get_project the summary with the owner's notes", async () => {
        dario.play([summaryStep("A price comparison for LEGO sets.", "BuyAllBricks compares LEGO prices across shops.")]);
        await check(T0);
        deps.store.setOwnerNotes(project.id, "Simon H runs the shop side.");
        // Written with these notes, so nothing is due when Talk asks
        deps.store.saveSummary(project.id, { summary: "BuyAllBricks compares LEGO prices across shops.", gist: "A price comparison for LEGO sets.", filesHash: (await centralFiles(project)).hash, writtenWithNotes: "Simon H runs the shop side.", model: "m" }, T0.toISOString());

        dario.play([tools(toolUse("a", "list_projects", {})), tools(toolUse("b", "get_project", { projectId: project.id })), { reply: [{ type: "text", text: "It's a LEGO price comparison." }] }]);
        const res = await call("POST", "/talk", { message: "What's BuyAllBricks?" });
        expect(res.status).toBe(200);
        await deps.summaries.settled();
        expect(dario.requests).toHaveLength(3);
        const list = JSON.parse(results(1)[0]!.content);
        expect(list[0]).toMatchObject({ name: "BuyAllBricks", gist: "A price comparison for LEGO sets.", ownerNotes: "Simon H runs the shop side." });
        const one = JSON.parse(results(2)[0]!.content);
        expect(one).toMatchObject({ summary: "BuyAllBricks compares LEGO prices across shops.", ownerNotes: "Simon H runs the shop side.", codeFolders: [dirs.code] });
    });
});
