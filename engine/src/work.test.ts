import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, type EngineDeps } from "./server.ts";
import type { NewProposal, Project, Proposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario, toolUse } from "./testing/fakeDario.ts";
import { branchCommitReturn, makeRepo } from "./testing/repo.ts";
import { WorkService } from "./work.ts";
import type { YeJob, YeOutcome, YeRunner } from "./ye.ts";

const dario = new FakeDario();
afterAll(() => dario.stop());

const done: YeOutcome = { ok: true, result: "Built it.", turns: 1, inputTokens: 0, outputTokens: 0 };

const idea = (title: string, kind: NewProposal["kind"] = "feature"): NewProposal => ({ title, what: "W", why: "Y", kind, size: "S", urgent: false });

const until = async (cond: () => boolean) => {
    for (let i = 0; i < 200 && !cond(); i++) await Bun.sleep(10);
    if (!cond()) throw new Error("timed out");
};

/** A Ye that commits on its own branch, so the build counts as done */
const committingYe =
    (jobs: YeJob[]): YeRunner =>
    async (job) => {
        jobs.push(job);
        await branchCommitReturn(job.cwd, `timothy/${jobs.length}`, `f${jobs.length}.ts`);
        return done;
    };

/** A Ye that waits until the test lets it finish */
function gatedYe() {
    const jobs: YeJob[] = [];
    const waiting: (() => void)[] = [];
    const ye: YeRunner = (job) =>
        new Promise((resolve) => {
            jobs.push(job);
            waiting.push(() => void branchCommitReturn(job.cwd, `timothy/${jobs.length}`, `f${jobs.length}.ts`).then(() => resolve(done)));
        });
    return { ye, jobs, release: () => waiting.shift()?.() };
}

const titleOf = (job: YeJob) => job.prompt.match(/^## (.+)$/m)![1];

function addProject(deps: EngineDeps, name: string, codeFolders: string[], ideas: NewProposal[]): { project: Project; proposals: Proposal[] } {
    const project = deps.store.createProject({ name, codeFolders, docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
    return { project, proposals: deps.store.proposals(project.id).reverse() };
}

/** Go, as if said at `at` */
const goAt = (deps: EngineDeps, p: Proposal, at: string) => {
    deps.store.decide(p.id, "go", "you");
    deps.store.db.query("UPDATE proposal SET decided_at = $at WHERE id = $id").run({ at, id: p.id });
};

const call = (deps: EngineDeps, path: string, body?: unknown) =>
    handle(
        new Request(`http://127.0.0.1${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }),
        deps,
    );

describe("start working", () => {
    test("builds the queue oldest Go first, skips a blocked one, then stops", async () => {
        const jobs: YeJob[] = [];
        const deps = testDeps({}, "t", committingYe(jobs));
        // One change at a time per project, so Wishlist is in a project of its own
        const shop = addProject(deps, "Shop", [await makeRepo()], [idea("Search")]);
        const cafe = addProject(deps, "Cafe", [await makeRepo()], [idea("Wishlist")]);
        const dirty = await makeRepo();
        const blog = addProject(deps, "Blog", [dirty], [idea("Comments")]);
        writeFileSync(join(dirty, "mine.ts"), "mine");
        goAt(deps, shop.proposals[0]!, "2026-12-01T10:00:00Z");
        goAt(deps, blog.proposals[0]!, "2026-12-02T10:00:00Z");
        goAt(deps, cafe.proposals[0]!, "2026-12-03T10:00:00Z");

        const before = await deps.work.now();
        expect(before.queue.map((q) => [q.proposal.title, q.blocked !== null])).toEqual([
            ["Search", false],
            ["Comments", true],
            ["Wishlist", false],
        ]);
        expect(before.queue[1]!.blocked).toContain("uncommitted changes");
        expect(before.button).toEqual({ action: "work", count: 2, disabled: null });

        await deps.work.start("work");
        await deps.work.settled();
        expect(jobs.map(titleOf)).toEqual(["Search", "Wishlist"]);

        const after = await deps.work.now();
        expect(after.session).toBeNull();
        expect(after.queue.map((q) => q.proposal.title)).toEqual(["Comments"]);
        // Nothing left that can be built: the button offers dreaming instead
        expect(after.button).toEqual({ action: "dream", count: 3, disabled: null });
        expect(after.reviews.map((r) => [r.title, r.held])).toEqual([
            ["Search", 0],
            ["Wishlist", 0],
        ]);
    });

    test("Stop lets the running build finish, then ends", async () => {
        const { ye, jobs, release } = gatedYe();
        const deps = testDeps({}, "t", ye);
        const { proposals } = addProject(deps, "Shop", [await makeRepo()], [idea("One"), idea("Two")]);
        proposals.forEach((p, i) => goAt(deps, p, `2026-12-0${i + 1}T10:00:00Z`));
        const dirty = await makeRepo();
        writeFileSync(join(dirty, "mine.ts"), "mine");
        goAt(deps, addProject(deps, "Blog", [dirty], [idea("Comments")]).proposals[0]!, "2026-12-05T10:00:00Z");

        await deps.work.start("work");
        await until(() => jobs.length === 1);
        const running = await deps.work.now();
        expect(running.doing).toMatchObject({ kind: "building", project: "Shop", title: "One" });
        // The project being built isn't checked mid-build; the others still are
        expect(running.queue.map((q) => [q.proposal.title, q.blocked !== null])).toEqual([
            ["Two", false],
            ["Comments", true],
        ]);
        expect(running.button).toEqual({ action: "stop", count: 0, disabled: null });
        await expect(deps.work.start("dream")).rejects.toMatchObject({ code: "busy" });

        deps.work.stop();
        expect((await deps.work.now()).button.disabled).toBe("Stops when the current one is done.");
        release();
        await deps.work.settled();
        expect(jobs.map(titleOf)).toEqual(["One"]);
        // Two waits for your review of One
        const after = await deps.work.now();
        expect(after.queue.map((q) => q.proposal.title)).toEqual(["Comments"]);
        expect(after.reviews).toMatchObject([{ title: "One", project: "Shop", held: 1 }]);
    });

    test("while Ye builds, its steps show on the Now page in plain words, newest first, with a tally; they're gone when it's done", async () => {
        let release = () => {};
        const deps = testDeps({}, "t", (job) => {
            job.onTool?.("Read", { path: `${job.cwd}/app.ts` });
            job.onTool?.("Read", { path: `${job.cwd}/db.ts` });
            job.onTool?.("Bash", { command: "bun test" });
            return new Promise((r) => (release = () => void branchCommitReturn(job.cwd, "timothy/1").then(() => r(done))));
        });
        const { proposals } = addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        goAt(deps, proposals[0]!, "2026-12-01T10:00:00Z");

        await deps.work.start("work");
        await until(() => deps.store.runningBuild() !== null);
        const running = await deps.work.now();
        expect(running.trail.map((s) => [s.text, s.count])).toEqual([
            ["Running the tests", 1],
            ["Reading the code", 2],
        ]);
        expect(running.tally).toEqual({ reads: 2, searches: 0, edits: 0, commands: 1 });
        release();
        await deps.work.settled();
        const after = await deps.work.now();
        expect(after.trail).toEqual([]);
        expect(after.tally).toBeNull();
    });

    test("knows every project: when it last changed and when he last worked on it, the dreamable ones first", async () => {
        const deps = testDeps();
        deps.store.createProject({ name: "Alpha", codeFolders: [], docFolders: [], people: [] });
        addProject(deps, "Shop", [await makeRepo()], []);
        const now = await deps.work.now();
        expect(now.projects.map((p) => [p.name, p.dreamable])).toEqual([
            ["Shop", true],
            ["Alpha", false],
        ]);
        expect(now.projects[0]!.lastWorkAt).not.toBeNull();
        expect(Date.now() - new Date(now.projects[0]!.lastChangeAt!).getTime()).toBeLessThan(60_000);
        expect(now.projects[1]).toMatchObject({ lastWorkAt: null, lastChangeAt: null });
    });

    test("a freeze that opens mid-session ends it after the current build; nothing starts during a freeze", async () => {
        const { ye, jobs, release } = gatedYe();
        const deps = testDeps({}, "t", ye);
        const shop = addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        const cafe = addProject(deps, "Cafe", [await makeRepo()], [idea("Two")]);
        [...shop.proposals, ...cafe.proposals].forEach((p, i) => goAt(deps, p, `2026-12-0${i + 1}T10:00:00Z`));

        await deps.work.start("work");
        await until(() => jobs.length === 1);
        deps.freeze.open();
        release();
        await deps.work.settled();
        expect(jobs).toHaveLength(1);

        const now = await deps.work.now();
        expect(now.doing.kind).toBe("freeze");
        expect(now.button).toEqual({ action: "work", count: 1, disabled: "Close the freeze first." });
        const refused = await call(deps, "/now/start", { kind: "work" });
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ error: "freeze_open" });
    });

    test("a failed build waits on you; Try again puts it back in the queue", async () => {
        const deps = testDeps({}, "t", async () => ({ ok: false, result: "", error: "Ran out of time.", turns: 0, inputTokens: 0, outputTokens: 0 }));
        const { proposals } = addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        goAt(deps, proposals[0]!, "2026-12-01T10:00:00Z");

        await deps.work.start("work");
        await deps.work.settled();
        const now = await deps.work.now();
        expect(now.queue).toEqual([]);
        expect(now.failed).toHaveLength(1);
        expect(now.failed[0]).toMatchObject({ project: "Shop", proposal: { title: "One" }, build: { error: "Ran out of time." } });

        const retried = (await (await call(deps, `/builds/${now.failed[0]!.build.id}/retry`, {})).json()) as { queue: unknown[]; failed: unknown[] };
        expect(retried.queue).toHaveLength(1);
        expect(retried.failed).toEqual([]);
        expect((await call(deps, "/builds/999/retry", {})).status).toBe(409);
    });
});

describe("start dreaming", () => {
    const folder = () => {
        const dir = mkdtempSync(join(tmpdir(), "heytimothy-dream-"));
        writeFileSync(join(dir, "README.md"), "# A project\n");
        return dir;
    };
    const submit = (title: string) => ({ reply: [toolUse("a", "submit_proposals", { proposals: [{ title, what: "W", why: "Y", kind: "fix", size: "XS" }] })] });

    test("dreams about every project with folders, the one dreamt about longest ago first", async () => {
        const deps = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } } });
        const old = addProject(deps, "Dreamt before", [folder()], []);
        const fresh = deps.store.createProject({ name: "Never dreamt", codeFolders: [folder()], docFolders: [], people: [] });
        deps.store.createProject({ name: "No folders", codeFolders: [], docFolders: [], people: [] });

        dario.play([submit("First idea"), submit("Second idea")]);
        expect((await deps.work.now()).button).toEqual({ action: "dream", count: 2, disabled: null });
        expect((await call(deps, "/now/start", { kind: "dream" })).status).toBe(200);
        await deps.work.settled();

        expect(deps.store.proposals(fresh.id).map((p) => p.title)).toEqual(["First idea"]);
        expect(deps.store.proposals(old.project.id).map((p) => p.title)).toEqual(["Second idea"]);
    });

    test("or only about the one project you name", async () => {
        const deps = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } } });
        const one = deps.store.createProject({ name: "One", codeFolders: [folder()], docFolders: [], people: [] });
        const other = deps.store.createProject({ name: "Other", codeFolders: [folder()], docFolders: [], people: [] });
        dario.play([submit("Only idea")]);
        expect((await call(deps, "/now/start", { kind: "dream", projectId: other.id })).status).toBe(200);
        await deps.work.settled();
        expect(deps.store.proposals(other.id).map((p) => p.title)).toEqual(["Only idea"]);
        expect(deps.store.dreamRuns(one.id)).toEqual([]);
        expect((await call(deps, "/now/start", { kind: "dream", projectId: 999 })).status).toBe(409);

        // During a freeze too: a dream about one project you asked for by hand still runs
        deps.freeze.open();
        dario.play([submit("Freeze idea")]);
        expect((await call(deps, "/now/start", { kind: "dream", projectId: one.id })).status).toBe(200);
        await deps.work.settled();
        expect(deps.store.proposals(one.id).map((p) => p.title)).toEqual(["Freeze idea"]);
        expect((await call(deps, "/now/start", { kind: "dream" })).status).toBe(409);
    });

    test("a project whose last dream failed waits on you, until a dream about it works", async () => {
        const deps = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } } });
        const p = deps.store.createProject({ name: "Squared", codeFolders: [folder()], docFolders: [], people: [] });
        const run = deps.store.startDreamRun(p.id);
        deps.store.finishDreamRun(run.id, { ok: false, error: "The dreamer used all 25 turns without finishing.", turns: 25, inputTokens: 0, outputTokens: 0, proposals: [] });
        expect((await deps.work.now()).failedDreams).toMatchObject([{ projectId: p.id, project: "Squared", error: "The dreamer used all 25 turns without finishing." }]);

        dario.play([submit("An idea")]);
        await deps.work.start("dream", p.id);
        await deps.work.settled();
        expect((await deps.work.now()).failedDreams).toEqual([]);
    });

    test("what a dream brought back stays on the Now page, decisions and all, until you say Done", async () => {
        const deps = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } } });
        const p = deps.store.createProject({ name: "Squared", codeFolders: [folder()], docFolders: [], people: [] });
        dario.play([{ reply: [toolUse("a", "submit_proposals", { proposals: [{ title: "One", what: "W", why: "Y", kind: "fix", size: "S" }, { title: "Two", what: "W", why: "Y", kind: "feature", size: "M" }] })] }]);
        await deps.work.start("dream", p.id);
        await deps.work.settled();

        const back = (await deps.work.now()).results;
        expect(back.dreams).toHaveLength(1);
        expect(back.dreams[0]).toMatchObject({ projectId: p.id, project: "Squared" });
        expect(back.dreams[0]!.proposals.map((x) => x.title)).toEqual(["One", "Two"]);

        deps.freeze.decide(back.dreams[0]!.proposals[0]!.id, "go");
        expect((await deps.work.now()).results.dreams[0]!.proposals.map((x) => x.status)).toEqual(["go", "open"]);

        const done = (await (await call(deps, "/now/seen", {})).json()) as { results: { dreams: unknown[] } };
        expect(done.results.dreams).toEqual([]);
    });

    test("with nothing to work on, the button says why", async () => {
        const deps = testDeps();
        expect((await deps.work.now()).button).toEqual({ action: "dream", count: 0, disabled: "Add a project with a code or document folder first." });
        expect((await call(deps, "/now/start", { kind: "work" })).status).toBe(409);
        expect((await call(deps, "/now/start", { kind: "nap" })).status).toBe(400);
    });
});

describe("pause", () => {
    test("with no pause he only works when you start him", async () => {
        const deps = testDeps();
        expect((await deps.work.now()).next).toEqual({ kind: "manual" });
        expect(deps.work.paused()).toBe(false);
    });

    test("a pause until a time is over by itself once the time passes", async () => {
        const deps = testDeps();
        const end = new Date(Date.now() + 3_600_000);
        const body = (await (await call(deps, "/pause", { until: end.toISOString() })).json()) as { next: unknown };
        expect(body.next).toEqual({ kind: "paused", until: end.toISOString() });
        expect(deps.work.paused()).toBe(true);

        const later = new Date(end.getTime() + 1000);
        expect(deps.work.paused(later)).toBe(false);
        expect((await deps.work.now(later)).next).toEqual({ kind: "manual" });
    });

    test("until you resume, however long that is", async () => {
        const deps = testDeps();
        const body = (await (await call(deps, "/pause", { until: null })).json()) as { next: unknown };
        expect(body.next).toEqual({ kind: "paused", until: null });
        expect(deps.work.paused(new Date("2099-01-01T00:00:00Z"))).toBe(true);

        const resumed = (await (await call(deps, "/resume", {})).json()) as { next: unknown };
        expect(resumed.next).toEqual({ kind: "manual" });
        expect(deps.work.paused()).toBe(false);
    });

    test("refuses a time that isn't one, or has passed", async () => {
        const deps = testDeps();
        expect(await (await call(deps, "/pause", {})).json()).toEqual({ error: "until_invalid" });
        expect(await (await call(deps, "/pause", { until: "soon" })).json()).toEqual({ error: "until_invalid" });
        expect(await (await call(deps, "/pause", { until: "2020-01-01T00:00:00Z" })).json()).toEqual({ error: "until_in_the_past" });
        expect(deps.work.paused()).toBe(false);
    });

    test("pausing mid-session acts like Stop; the buttons still start work while paused", async () => {
        const { ye, jobs, release } = gatedYe();
        const deps = testDeps({}, "t", ye);
        const shop = addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        const cafe = addProject(deps, "Cafe", [await makeRepo()], [idea("Two")]);
        [...shop.proposals, ...cafe.proposals].forEach((p, i) => goAt(deps, p, `2026-12-0${i + 1}T10:00:00Z`));

        await deps.work.start("work");
        await until(() => jobs.length === 1);
        const paused = (await (await call(deps, "/pause", { until: null })).json()) as { session: unknown };
        expect(paused.session).toEqual({ kind: "work", stopping: true, auto: false });
        release();
        await deps.work.settled();
        expect(jobs.map(titleOf)).toEqual(["One"]);

        expect((await call(deps, "/now/start", { kind: "work" })).status).toBe(200);
        await until(() => jobs.length === 2);
        release();
        await deps.work.settled();
        expect(jobs.map(titleOf)).toEqual(["One", "Two"]);
        expect(deps.work.paused()).toBe(true);
    });

    test("survives a restart: a new WorkService on the same store is still paused", () => {
        const deps = testDeps();
        const end = new Date(Date.now() + 86_400_000);
        deps.work.pause(end);
        const again = new WorkService(deps.store, deps.config, deps.freeze, deps.builds);
        expect(again.pausedUntil()).toEqual({ until: end.toISOString() });
        again.pause(null);
        expect(new WorkService(deps.store, deps.config, deps.freeze, deps.builds).pausedUntil()).toEqual({ until: null });
    });
});

describe("the freeze page", () => {
    test("shows the freeze that just closed, with what came of it", () => {
        const deps = testDeps();
        const { proposals } = addProject(deps, "Shop", [], [idea("Go"), idea("Veto"), idea("Left open")]);
        expect(deps.freeze.overview().last).toBeNull();
        deps.freeze.open();
        deps.freeze.decide(proposals[0]!.id, "go");
        deps.freeze.decide(proposals[1]!.id, "veto");
        deps.freeze.close("you");
        // A feature is above the default bar, so what was left open waits
        expect(deps.freeze.overview().last).toMatchObject({ closedBy: "you", go: 1, waiting: 1, vetoed: 1 });
    });
});
