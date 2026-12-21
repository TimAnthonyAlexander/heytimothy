import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dreamSettled } from "./dreams.ts";
import { Scheduler } from "./schedule.ts";
import { handle, type EngineDeps } from "./server.ts";
import type { SignReader } from "./signs.ts";
import type { NewProposal, Project, Proposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario, toolUse } from "./testing/fakeDario.ts";
import { branchCommitReturn, makeRepo, sh } from "./testing/repo.ts";
import type { YeJob, YeOutcome, YeRunner } from "./ye.ts";

const dario = new FakeDario();
afterAll(() => dario.stop());

const out = (over: Partial<YeOutcome> = {}): YeOutcome => ({ ok: true, result: "Done.", turns: 1, inputTokens: 0, outputTokens: 0, ...over });

/** Ye, one script per run, in order; each run is recorded */
function scripted(steps: ((job: YeJob) => Promise<YeOutcome>)[]) {
    const jobs: YeJob[] = [];
    const ye: YeRunner = (job) => {
        jobs.push(job);
        return steps[jobs.length - 1]?.(job) ?? Promise.resolve(out({ ok: false, error: "No script." }));
    };
    return { ye, jobs };
}

/** Runs until stopped, then hands in what a stopped Ye leaves */
const untilStopped = (job: YeJob) =>
    new Promise<YeOutcome>((resolve) => {
        const stopped = () => resolve(out({ ok: false, result: "", error: "Paused.", sessionId: "s1" }));
        if (job.signal!.aborted) stopped();
        else job.signal!.addEventListener("abort", stopped);
    });

const until = async (cond: () => boolean) => {
    for (let i = 0; i < 300 && !cond(); i++) await Bun.sleep(10);
    if (!cond()) throw new Error("timed out");
};

const idea = (title: string): NewProposal => ({ title, what: "W", why: "Y", kind: "feature", size: "S", urgent: false });

/** A project with Go'd ideas, dreamt about just now (so no dream is due) */
function addProject(deps: EngineDeps, name: string, codeFolders: string[], ideas: NewProposal[]): { project: Project; proposals: Proposal[] } {
    const project = deps.store.createProject({ name, codeFolders, docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
    const proposals = deps.store.proposals(project.id).reverse();
    proposals.forEach((p) => deps.store.decide(p.id, "go", "you"));
    return { project, proposals };
}

const call = (deps: EngineDeps, path: string, method = "GET", body?: unknown) =>
    handle(new Request(`http://127.0.0.1${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }), deps);

const switchTo = async (deps: EngineDeps, id: number, on: boolean) => (await (await call(deps, `/projects/${id}/on`, "PUT", { on })).json()) as { project: Project; now: { projects: { id: number; off: boolean; dreamable: boolean }[] } };

const folder = () => {
    const dir = mkdtempSync(join(tmpdir(), "heytimothy-off-"));
    writeFileSync(join(dir, "README.md"), "# A project\n");
    return dir;
};

const noSigns: SignReader = { look: async () => {}, of: async () => ({ dirty: false, lastAt: 0 }), forget: () => {} };

describe("a project switched off", () => {
    test("is left out of the queue, Start working, Start dreaming and his own work; started on its own, it says why; on again, all is back", async () => {
        const deps = testDeps({ auto: { enabled: true }, dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } } }, "t", async (job) => {
            await branchCommitReturn(job.cwd, "timothy/1");
            return out();
        });
        const scheduler = new Scheduler(deps.store, deps.config, deps.work, { battery: async () => null, signs: noSigns });
        const { project } = addProject(deps, "Ollie", [await makeRepo()], [idea("Bottles")]);

        const off = await switchTo(deps, project.id, false);
        expect(off.project.off).toBe(true);
        expect(off.now.projects).toEqual([expect.objectContaining({ id: project.id, off: true, dreamable: false })]);
        expect(deps.store.getProject(project.id)!.off).toBe(true);
        const now = await deps.work.now();
        expect(now.queue).toEqual([]);
        expect(now.next).toEqual({ kind: "nothing" });
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();

        expect(await (await call(deps, "/now/start", "POST", { kind: "work" })).json()).toMatchObject({ error: "nothing_to_do" });
        expect(await (await call(deps, "/now/start", "POST", { kind: "dream" })).json()).toMatchObject({ error: "nothing_to_do" });
        const fromPage = await call(deps, "/now/start", "POST", { kind: "dream", projectId: project.id });
        expect(fromPage.status).toBe(409);
        expect(await fromPage.json()).toEqual({ error: "off", detail: "Ollie is switched off. Turn it on to let Timothy work there." });
        const direct = await call(deps, `/projects/${project.id}/dreams`, "POST");
        expect(direct.status).toBe(409);
        expect(await direct.json()).toMatchObject({ error: "off" });
        expect(await deps.builds.check(deps.store.proposals(project.id)[0]!.id)).toBe("Ollie is switched off.");
        expect(deps.store.dreamRuns(project.id)).toHaveLength(1);
        expect((await call(deps, `/projects/${project.id}/on`, "PUT", { on: "yes" })).status).toBe(400);

        // On again: he looks at once and builds there on his own
        await switchTo(deps, project.id, true);
        await until(() => deps.store.builds(project.id).length === 1);
        await deps.work.settled();
        expect(deps.store.builds(project.id)[0]).toMatchObject({ status: "done", auto: true });
    });

    test("while he builds there: put away like Pause work, parked with no hold, and it goes on only once the project is on again", async () => {
        const { ye, jobs } = scripted([
            async (job) => {
                await sh(job.cwd, "git switch -qc timothy/1-bottles && echo 'b' > bottles.ts");
                job.onTool?.("Write", { path: join(job.cwd, "bottles.ts") });
                return untilStopped(job);
            },
            async (job) => {
                await sh(job.cwd, "git add -A && git commit -qm 'WIP: bottles' && git switch -q main");
                return out({ sessionId: "s1" });
            },
            async (job) => {
                await sh(job.cwd, "git switch -q timothy/1-bottles && echo 'c' >> bottles.ts && git commit -qam done && git switch -q main");
                return out({ sessionId: "s1" });
            },
        ]);
        // dario is the fake, in case anything dreams
        const deps = testDeps({ auto: { enabled: true }, dario: { baseUrl: dario.url } }, "t", ye);
        const scheduler = new Scheduler(deps.store, deps.config, deps.work, { battery: async () => null, signs: noSigns });
        const repo = await makeRepo();
        const { project, proposals } = addProject(deps, "Ollie", [repo], [idea("Bottles")]);
        await deps.work.start("work");
        await until(() => jobs.length === 1);

        await switchTo(deps, project.id, false);
        await deps.work.settled();
        await until(() => deps.store.latestBuild(proposals[0]!.id)?.status === "paused");
        // The wrap-up continued Ye's session and put everything back on your branch
        expect(jobs).toHaveLength(2);
        expect(jobs[1]!.resume).toBe("s1");
        const parked = deps.store.latestBuild(proposals[0]!.id)!;
        expect(parked).toMatchObject({ status: "paused", hold: { until: null, done: false }, problems: [], branches: [{ branch: "timothy/1-bottles", commits: 1 }] });
        expect((await deps.work.now()).handBack).toMatchObject({ project: "Ollie", phase: "yours" });
        // Off: not parked as far as the Now page knows, and nothing continues it
        expect((await deps.work.now()).parked).toEqual([]);
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();
        expect(jobs).toHaveLength(2);

        await switchTo(deps, project.id, true);
        await until(() => jobs.length === 3);
        expect(jobs[2]!.resume).toBe("s1");
        await until(() => deps.store.latestBuild(proposals[0]!.id)?.status === "done");
        await deps.work.settled();
    });

    test("while he dreams about it: the dream stops at once, saying why", async () => {
        const deps = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } } });
        const ollie = deps.store.createProject({ name: "Ollie", codeFolders: [folder()], docFolders: [], people: [] });
        const units = deps.store.createProject({ name: "Units", codeFolders: [folder()], docFolders: [], people: [] });
        // Ollie's dreamer hangs on dario; Units comes next in the same session
        dario.play([{ stall: true }, { reply: [toolUse("a", "submit_proposals", { proposals: [{ title: "Faster", what: "W", why: "Y", kind: "fix", size: "XS" }] })] }]);
        await deps.work.start("dream");
        await until(() => dario.requests.length === 1);
        expect((await deps.work.now()).doing).toMatchObject({ kind: "dreaming", projects: ["Ollie"] });

        await switchTo(deps, ollie.id, false);
        await dreamSettled(ollie.id);
        expect(deps.store.dreamRuns(ollie.id)[0]).toMatchObject({ status: "failed", error: "Stopped: you switched the project off." });
        await deps.work.settled();
        expect(deps.store.proposals(units.id).map((p) => p.title)).toEqual(["Faster"]);
        // Its failed dream isn't put to you while it's off
        expect((await deps.work.now()).failedDreams).toEqual([]);
    });
});
