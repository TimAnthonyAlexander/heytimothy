import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Scheduler } from "./schedule.ts";
import { handle, type EngineDeps } from "./server.ts";
import type { ProjectSigns, SignReader } from "./signs.ts";
import type { NewProposal, Project, Proposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { branchCommitReturn, makeRepo, sh } from "./testing/repo.ts";
import { holdFor } from "./work.ts";
import type { YeJob, YeOutcome, YeRunner } from "./ye.ts";

const MIN = 60_000;
const out = (over: Partial<YeOutcome> = {}): YeOutcome => ({ ok: true, result: "Done.", turns: 1, inputTokens: 0, outputTokens: 0, ...over });
const paused = out({ ok: false, result: "", error: "Paused.", sessionId: "s1" });

/** Ye, one script per run, in order; each run is recorded */
function scripted(steps: ((job: YeJob) => Promise<YeOutcome>)[]) {
    const jobs: YeJob[] = [];
    const ye: YeRunner = (job) => {
        jobs.push(job);
        return steps[jobs.length - 1]?.(job) ?? Promise.resolve(out({ ok: false, error: "No script." }));
    };
    return { ye, jobs };
}

/** Runs until paused, then hands in what a stopped Ye leaves */
const untilPaused = (job: YeJob, then: YeOutcome = paused) =>
    new Promise<YeOutcome>((resolve) => (job.signal!.aborted ? resolve(then) : job.signal!.addEventListener("abort", () => resolve(then))));

const until = async (cond: () => boolean) => {
    for (let i = 0; i < 300 && !cond(); i++) await Bun.sleep(10);
    if (!cond()) throw new Error("timed out");
};

const idea = (title: string): NewProposal => ({ title, what: "W", why: "Y", kind: "feature", size: "S", urgent: false });

function addProject(deps: EngineDeps, name: string, codeFolders: string[], ideas: NewProposal[]): { project: Project; proposals: Proposal[] } {
    const project = deps.store.createProject({ name, codeFolders, docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
    const proposals = deps.store.proposals(project.id).reverse();
    proposals.forEach((p, i) => {
        deps.store.decide(p.id, "go", "you");
        deps.store.db.query("UPDATE proposal SET decided_at = $at WHERE id = $id").run({ at: `2026-12-0${i + 1}T10:00:00Z`, id: p.id });
    });
    return { project, proposals };
}

const call = (deps: EngineDeps, path: string, body?: unknown) =>
    handle(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }), deps);

describe("pause work", () => {
    test("before he changed anything: no wrap-up run; the build is parked with its session, first in the queue", async () => {
        const { ye, jobs } = scripted([
            async (job) => {
                job.onTool?.("Read", { path: join(job.cwd, "app.ts") });
                return untilPaused(job);
            },
        ]);
        const deps = testDeps({}, "t", ye);
        const { project, proposals } = addProject(deps, "Shop", [await makeRepo()], [idea("Wishlist")]);
        await deps.work.start("work");
        await until(() => jobs.length === 1);
        expect(deps.work.presence()).toMatchObject({ working: true, line: "Working on Shop", pause: "build", widget: true });

        const at = new Date();
        const res = await call(deps, "/now/pause", { need: "1h" });
        expect(res.status).toBe(200);
        await deps.work.settled();

        expect(jobs).toHaveLength(1);
        const build = deps.store.builds(project.id)[0]!;
        expect(build).toMatchObject({ status: "paused", yeSession: "s1", problems: [] });
        expect(build.hold.done).toBe(false);
        expect(Date.parse(build.hold.until!) - at.getTime()).toBeGreaterThanOrEqual(59 * MIN);
        const now = await deps.work.now();
        expect(now.handBack).toMatchObject({ project: "Shop", phase: "yours", problems: [] });
        expect(now.parked).toEqual([{ buildId: build.id, proposalId: proposals[0]!.id, projectId: project.id, project: "Shop", title: "Wishlist", hold: build.hold }]);
        expect(now.queue.map((q) => q.proposal.id)).toEqual([proposals[0]!.id]);
        expect(now.failed).toEqual([]);
        expect(now.session).toBeNull();
    });

    test("after edits: Ye continues its session to put the work away, the harness checks the end state, and the session moves on elsewhere", async () => {
        const shopRepo = await makeRepo();
        const { ye, jobs } = scripted([
            async (job) => {
                await sh(job.cwd, "git switch -qc timothy/1-wishlist && echo 'export const w = 1;' > wish.ts");
                job.onTool?.("Write", { path: join(job.cwd, "wish.ts") });
                return untilPaused(job);
            },
            async (job) => {
                await sh(job.cwd, "git add -A && git commit -qm 'WIP: wishlist' && git switch -q main");
                return out({ sessionId: "s1" });
            },
            async (job) => {
                await branchCommitReturn(job.cwd, "timothy/3-comments");
                return out();
            },
        ]);
        const deps = testDeps({}, "t", ye);
        const shop = addProject(deps, "Shop", [shopRepo], [idea("Wishlist"), idea("Search")]);
        const blog = addProject(deps, "Blog", [await makeRepo()], [idea("Comments")]);
        deps.store.db.query("UPDATE proposal SET decided_at = '2026-12-05T10:00:00Z' WHERE id = $id").run({ id: blog.proposals[0]!.id });
        await deps.work.start("work");
        await until(() => jobs.length === 1);
        deps.work.pauseWork("done");
        expect(deps.work.presence()).toMatchObject({ working: true, line: "Putting Shop back…", pause: null });
        await until(() => jobs.length >= 2);
        await until(() => deps.store.builds(blog.project.id).length === 1);
        await deps.work.settled();

        const wrap = jobs[1]!;
        expect(wrap.resume).toBe("s1");
        expect(wrap.cwd).toBe(shopRepo);
        expect(wrap.prompt).toContain("`timothy/1-wishlist`");
        expect(wrap.prompt).toContain(`- ${shopRepo}: main`);
        const parked = deps.store.builds(shop.project.id)[0]!;
        expect(parked).toMatchObject({ status: "paused", problems: [], hold: { until: null, done: true }, branches: [{ branch: "timothy/1-wishlist", commits: 1 }] });
        // Search is in the project you took back; Comments isn't
        expect(jobs).toHaveLength(3);
        expect(jobs[2]!.prompt).toContain("## Comments");
        expect(deps.store.builds(shop.project.id)).toHaveLength(1);
        expect((await deps.work.now()).handBack).toMatchObject({ project: "Shop", phase: "yours", problems: [] });
    });

    test("a wrap-up that leaves the repo on his branch is said plainly, and the build waits until it's back", async () => {
        const { ye, jobs } = scripted([
            async (job) => {
                await sh(job.cwd, "git switch -qc timothy/1-wishlist && echo 'w' > wish.ts");
                job.onTool?.("Edit", { path: join(job.cwd, "wish.ts") });
                return untilPaused(job);
            },
            async (job) => {
                await sh(job.cwd, "git add -A && git commit -qm 'WIP: wishlist'");
                return out({ ok: false, error: "Ran out of turns." });
            },
        ]);
        const deps = testDeps({}, "t", ye);
        const repo = await makeRepo();
        const { proposals } = addProject(deps, "Shop", [repo], [idea("Wishlist")]);
        await deps.work.start("work");
        await until(() => jobs.length === 1);
        deps.work.pauseWork("15m");
        await deps.work.settled();

        const now = await deps.work.now();
        expect(now.handBack!.problems).toEqual(["Putting it away went wrong: Ran out of turns.", `${repo} is on timothy/1-wishlist, not main.`]);
        expect(await deps.builds.check(proposals[0]!.id)).toBe(`${repo} is still on timothy/1-wishlist.`);
        await sh(repo, "git switch -q main");
        expect(await deps.builds.check(proposals[0]!.id)).toBeNull();
    });

    test("nothing to pause, or a need that isn't one, is refused", async () => {
        const deps = testDeps();
        expect((await call(deps, "/now/pause", { need: "15m" })).status).toBe(409);
        expect((await call(deps, "/now/pause", { need: "a while" })).status).toBe(400);
    });

    test("how long you need it: 15 minutes, an hour, the rest of today, until you're done", () => {
        const at = new Date(2026, 11, 21, 14, 10);
        expect(holdFor("15m", at)).toEqual({ until: new Date(2026, 11, 21, 14, 25).toISOString(), done: false });
        expect(holdFor("1h", at)).toEqual({ until: new Date(2026, 11, 21, 15, 10).toISOString(), done: false });
        expect(holdFor("today", at)).toEqual({ until: new Date(2026, 11, 22, 0, 0).toISOString(), done: false });
        expect(holdFor("done", at)).toEqual({ until: null, done: true });
    });
});

// ── Continuing later, on his own ──

function fakeSigns(): SignReader & { set: (id: number, s: ProjectSigns) => void } {
    const signs = new Map<number, ProjectSigns>();
    return { look: async () => {}, of: async (p) => signs.get(p.id) ?? { dirty: false, lastAt: 0 }, forget: () => {}, set: (id, s) => signs.set(id, s) };
}

async function parkedSetup(need: "15m" | "done") {
    let release: () => void = () => {};
    const { ye, jobs } = scripted([
        (job) => untilPaused(job),
        (job) =>
            new Promise((resolve) => {
                release = () => void branchCommitReturn(job.cwd, "timothy/1-wishlist").then(() => resolve(out({ sessionId: "s1" })));
            }),
    ]);
    const deps = testDeps({ auto: { enabled: true } }, "t", ye);
    let t = Date.now();
    const signs = fakeSigns();
    const scheduler = new Scheduler(deps.store, deps.config, deps.work, { battery: async () => null, signs, clock: () => new Date(t) }, deps.aside);
    const repo = await makeRepo();
    const { project, proposals } = addProject(deps, "Shop", [repo], [idea("Wishlist"), idea("Search")]);
    await deps.work.start("work");
    await until(() => jobs.length === 1);
    deps.work.pauseWork(need);
    await deps.work.settled();
    return { deps, scheduler, signs, jobs, repo, project, proposals, release: () => release(), later: (ms: number) => (t = Date.now() + ms) };
}

describe("a paused build continues", () => {
    test("first, once the time you needed is over, and only when the repo is clean", async () => {
        const { deps, scheduler, signs, jobs, repo, project, proposals, release, later } = await parkedSetup("15m");
        expect(jobs).toHaveLength(1);

        later(5 * MIN);
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();
        // Held for the time you needed, and you're not otherwise there: he goes on when it's over
        const next = (await deps.work.now()).next;
        expect(next).toEqual({ kind: "at", at: deps.work.parked()[0]!.hold.until! });

        later(20 * MIN);
        writeFileSync(join(repo, "mine.ts"), "mine");
        signs.set(project.id, { dirty: true, lastAt: 0 });
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();

        await sh(repo, "rm mine.ts");
        signs.set(project.id, { dirty: false, lastAt: 0 });
        await scheduler.tick();
        await until(() => jobs.length === 2);
        expect(jobs[1]!.resume).toBe("s1");
        // He's in it again: no "Shop is yours." next to "Working on Shop"
        expect((await deps.work.now()).handBack).toBeNull();
        expect(jobs[1]!.prompt).toContain("Continue where you left off");
        // Paused before anything was committed (as Haiku did for real): it isn't told about a WIP commit that doesn't exist
        expect(jobs[1]!.prompt).toContain("Nothing of your work was committed before the pause");
        expect(jobs[1]!.prompt).not.toContain("is committed on");
        expect(jobs[1]!.prompt).toContain(`- ${repo}: main`);
        release();
        await until(() => deps.store.latestBuild(proposals[0]!.id)?.status === "done");
        deps.work.stop();
        await deps.work.settled();
        expect(deps.store.latestBuild(proposals[0]!.id)).toMatchObject({ status: "done", auto: true, branch: "timothy/1-wishlist", branches: [{ branch: "timothy/1-wishlist", commits: 1 }] });
        expect((await deps.work.now()).parked).toEqual([]);
    });

    test("until you're done: as if you'd just been working there", async () => {
        const { deps, scheduler, jobs, release, later } = await parkedSetup("done");
        later(60 * MIN);
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();
        later(3 * 60 * MIN);
        await scheduler.tick();
        await until(() => jobs.length === 2);
        expect(jobs[1]!.resume).toBe("s1");
        release();
        deps.work.stop();
        await deps.work.settled();
    });
});
