import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Battery } from "./power.ts";
import { inWindow, plan, Scheduler, type Candidate, type PlanFacts } from "./schedule.ts";
import { handle, type EngineDeps } from "./server.ts";
import type { Settings } from "./settings.ts";
import type { ProjectSigns, SignReader } from "./signs.ts";
import type { NewProposal, Project, Proposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario, toolUse } from "./testing/fakeDario.ts";
import { branchCommitReturn, makeRepo } from "./testing/repo.ts";
import { WorkService } from "./work.ts";
import type { YeJob, YeOutcome, YeRunner } from "./ye.ts";

const HOUR = 3_600_000;
// Monday 21 December 2026, local time
const monday = (hour: number, day = 21) => new Date(2026, 11, day, hour, 0, 0, 0);

const auto: Settings["auto"] = {
    enabled: true,
    allowed: true,
    daytime: true,
    days: "every_day",
    fromHour: 0,
    toHour: 24,
    daytimeCap: 3,
    batteryStart: 60,
    batteryStop: 30,
    activeHours: 2,
    dreamEveryHours: 24,
    staleAfterHours: 24,
    oldChanges: "ask",
};

const project = (id: number, over: Partial<Candidate> = {}): Candidate => ({ id, name: `P${id}`, allowed: true, active: null, builds: 0, dreamDueAt: null, ...over });

const facts = (over: Partial<PlanFacts> = {}): PlanFacts => ({
    at: monday(12),
    auto,
    paused: null,
    freezeOpen: false,
    session: null,
    autoStartsToday: 0,
    battery: null,
    projects: [project(1, { builds: 1 })],
    ...over,
});

describe("when he starts on his own", () => {
    test("starts building when nothing holds him back", () => {
        expect(plan(facts())).toEqual({ next: { kind: "soon" }, start: { kind: "work", projects: [1] } });
    });

    test("each thing that holds him back", () => {
        expect(plan(facts({ paused: { until: null } })).next).toEqual({ kind: "paused", until: null });
        expect(plan(facts({ auto: { ...auto, enabled: false } })).next).toEqual({ kind: "manual" });
        expect(plan(facts({ freezeOpen: true })).next).toEqual({ kind: "freeze" });
        expect(plan(facts({ session: { auto: false } })).next).toEqual({ kind: "working", auto: false, hoursAt: null });
        // A session you started outside his hours: after it, back to them, and when they begin
        expect(plan(facts({ session: { auto: false }, auto: { ...auto, fromHour: 2, toHour: 7 } })).next).toEqual({ kind: "working", auto: false, hoursAt: monday(2, 22).toISOString() });
        expect(plan(facts({ session: { auto: true }, auto: { ...auto, fromHour: 2, toHour: 7 } })).next).toEqual({ kind: "working", auto: true, hoursAt: null });
        expect(plan(facts({ auto: { ...auto, fromHour: 22, toHour: 7 } })).next).toEqual({ kind: "at", at: monday(22).toISOString() });
        expect(plan(facts({ autoStartsToday: 3 })).next).toEqual({ kind: "capped", done: 3, cap: 3, until: monday(22).toISOString() });
        expect(plan(facts({ battery: { onPower: false, percent: 59 } })).next).toEqual({ kind: "battery", percent: 59 });
        for (const f of [facts({ paused: { until: null } }), facts({ freezeOpen: true }), facts({ autoStartsToday: 3 }), facts({ battery: { onPower: false, percent: 20 } })]) {
            expect(plan(f).start).toBeUndefined();
        }
    });

    test("battery: on power or at 60% and up", () => {
        expect(plan(facts({ battery: { onPower: false, percent: 60 } })).start).toBeDefined();
        expect(plan(facts({ battery: { onPower: true, percent: 5 } })).start).toBeDefined();
        // A desktop Mac
        expect(plan(facts({ battery: { onPower: true, percent: null } })).start).toBeDefined();
    });

    test("the daytime limit counts by day; nights have none", () => {
        expect(plan(facts({ at: monday(23), autoStartsToday: 9 })).start).toBeDefined();
        expect(plan(facts({ at: monday(5), autoStartsToday: 9 })).start).toBeDefined();
        expect(plan(facts({ at: monday(21), autoStartsToday: 2 })).start).toBeDefined();
        // Hours that end before night: back the next morning, when the count starts over
        expect(plan(facts({ autoStartsToday: 3, auto: { ...auto, fromHour: 9, toHour: 18 } })).next).toMatchObject({ kind: "capped", until: monday(9, 22).toISOString() });
    });

    test("hours: a night belongs to the day it began", () => {
        const nights = { days: "weekdays", fromHour: 22, toHour: 7 };
        expect(inWindow(new Date(2026, 11, 25, 23), nights)).toBe(true); // Friday night
        expect(inWindow(new Date(2026, 11, 26, 3), nights)).toBe(true); // …into Saturday
        expect(inWindow(new Date(2026, 11, 26, 23), nights)).toBe(false); // Saturday night
        expect(inWindow(new Date(2026, 11, 21, 3), nights)).toBe(false); // Sunday night into Monday
        expect(inWindow(new Date(2026, 11, 21, 12), nights)).toBe(false);
        expect(inWindow(new Date(2026, 11, 26, 12), { days: "weekends", fromHour: 0, toHour: 24 })).toBe(true);
    });

    test("builds first, only in projects you're not in and that let him; then dreams", () => {
        const due = monday(12).getTime() - HOUR;
        const projects = [
            project(1, { builds: 2, active: "working" }),
            project(2, { builds: 1, allowed: false }),
            project(3, { builds: 1 }),
            project(4, { dreamDueAt: due }),
        ];
        expect(plan(facts({ projects })).start).toEqual({ kind: "work", projects: [3] });
        expect(plan(facts({ projects: projects.filter((p) => p.id !== 3) })).start).toEqual({ kind: "dream", projects: [4] });
    });

    test("says who he's waiting for, or when the next dream is due", () => {
        const at = monday(12).getTime();
        expect(plan(facts({ projects: [project(1, { builds: 1, active: "working" }), project(2, { dreamDueAt: at, active: "changes" })] })).next).toEqual({
            kind: "waiting",
            projects: ["P1", "P2"],
            changes: false,
        });
        expect(plan(facts({ projects: [project(1, { builds: 1, active: "changes" })] })).next).toEqual({ kind: "waiting", projects: ["P1"], changes: true });
        expect(plan(facts({ projects: [project(1, { dreamDueAt: at + 3 * HOUR })] })).next).toEqual({ kind: "at", at: new Date(at + 3 * HOUR).toISOString() });
        // Due at night but he only works days: the next morning
        expect(plan(facts({ auto: { ...auto, fromHour: 9, toHour: 17 }, projects: [project(1, { dreamDueAt: monday(20).getTime() })] })).next).toEqual({
            kind: "at",
            at: monday(9, 22).toISOString(),
        });
        expect(plan(facts({ projects: [project(1)] })).next).toEqual({ kind: "nothing" });
        expect(plan(facts({ projects: null })).next).toEqual({ kind: "soon" });
    });

    test("paused for 15 minutes and you're not otherwise there: he says when he goes on, not that he waits for you to leave", () => {
        const at = monday(12).getTime();
        const held = project(1, { builds: 1, active: "working", heldUntil: at + 15 * 60_000 });
        expect(plan(facts({ projects: [held] })).next).toEqual({ kind: "at", at: new Date(at + 15 * 60_000).toISOString() });
        // A dream due sooner elsewhere comes first
        expect(plan(facts({ projects: [held, project(2, { dreamDueAt: at + 5 * 60_000 })] })).next).toEqual({ kind: "at", at: new Date(at + 5 * 60_000).toISOString() });
        // Anyone really working somewhere: waiting for them, named only where they are
        expect(plan(facts({ projects: [held, project(2, { builds: 1, active: "working" })] })).next).toEqual({ kind: "waiting", projects: ["P2"], changes: false });
    });

    test("a project that's yours by day waits for the night", () => {
        const at = monday(12).getTime();
        const night = monday(22).getTime();
        const byNight = project(1, { builds: 1, active: "working", heldUntil: night });
        expect(plan(facts({ projects: [byNight] })).next).toEqual({ kind: "at", at: new Date(night).toISOString() });
        // A dream not due before the night waits for the night too
        expect(plan(facts({ projects: [project(1, { active: "working", heldUntil: night, dreamDueAt: at + HOUR })] })).next).toEqual({ kind: "at", at: new Date(night).toISOString() });
    });
});

describe("the daytime count", () => {
    test("counts only what he started on his own, within the span", () => {
        const deps = testDeps();
        const p = deps.store.createProject({ name: "Shop", codeFolders: [], docFolders: [], people: [] });
        const at = (table: string, id: number, iso: string) => deps.store.db.query(`UPDATE ${table} SET started_at = $iso WHERE id = $id`).run({ iso, id });
        at("dream_run", deps.store.startDreamRun(p.id, true).id, "2026-12-21T10:00:00.000Z");
        at("dream_run", deps.store.startDreamRun(p.id, false).id, "2026-12-21T11:00:00.000Z");
        at("dream_run", deps.store.startDreamRun(p.id, true).id, "2026-12-21T23:00:00.000Z");
        const run = deps.store.startDreamRun(p.id);
        deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: [{ title: "T", what: "W", why: "Y", kind: "fix", size: "S", urgent: false }] });
        const proposalId = deps.store.proposals(p.id)[0]!.id;
        at("build", deps.store.startBuild({ proposalId, projectId: p.id, branch: "b", model: "m", auto: true }).id, "2026-12-21T12:00:00.000Z");
        at("build", deps.store.startBuild({ proposalId, projectId: p.id, branch: "b", model: "m" }).id, "2026-12-21T13:00:00.000Z");
        expect(deps.store.autoStarts("2026-12-21T08:00:00.000Z", "2026-12-21T22:00:00.000Z")).toBe(2);
    });
});

// ── The scheduler in the engine, with fake signs and battery ──

const dario = new FakeDario();
afterAll(() => dario.stop());

const done: YeOutcome = { ok: true, result: "Built it.", turns: 1, inputTokens: 0, outputTokens: 0 };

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

const until = async (cond: () => boolean) => {
    for (let i = 0; i < 300 && !cond(); i++) await Bun.sleep(10);
    if (!cond()) throw new Error("timed out");
};

const idea = (title: string): NewProposal => ({ title, what: "W", why: "Y", kind: "feature", size: "S", urgent: false });

/** A project with Go'd ideas, dreamt about just now */
function addProject(deps: EngineDeps, name: string, codeFolders: string[], ideas: NewProposal[]): { project: Project; proposals: Proposal[] } {
    const project = deps.store.createProject({ name, codeFolders, docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
    const proposals = deps.store.proposals(project.id).reverse();
    proposals.forEach((p) => deps.store.decide(p.id, "go", "you"));
    return { project, proposals };
}

function fakeSigns(): SignReader & { set: (id: number, s: ProjectSigns) => void } {
    const signs = new Map<number, ProjectSigns>();
    return {
        look: async () => {},
        of: async (p) => signs.get(p.id) ?? { dirty: false, lastAt: 0 },
        forget: () => {},
        set: (id, s) => signs.set(id, s),
    };
}

// Noon today, so what's started now counts as today's daytime
const noon = () => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    return d;
};

function scheduled(ye?: YeRunner, central: Record<string, unknown> = {}) {
    const deps = testDeps({ auto: { enabled: true }, dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } }, ...central }, "t", ye);
    let battery: Battery | null = null;
    const signs = fakeSigns();
    const scheduler = new Scheduler(deps.store, deps.config, deps.work, { battery: async () => battery, signs, clock: noon });
    return { deps, scheduler, signs, setBattery: (b: Battery | null) => (battery = b) };
}

const call = (deps: EngineDeps, path: string, body?: unknown) =>
    handle(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }), deps);

describe("the scheduler", () => {
    test("builds on his own where you're not working, and marks it as his", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler, signs } = scheduled(ye);
        const mine = addProject(deps, "Mine", [await makeRepo()], [idea("Busy")]);
        const free = addProject(deps, "Free", [await makeRepo()], [idea("Wishlist")]);
        signs.set(mine.project.id, { dirty: false, lastAt: noon().getTime() - HOUR });

        await scheduler.tick();
        await until(() => jobs.length === 1);
        expect((await deps.work.now()).session).toEqual({ kind: "work", stopping: false, auto: true });
        expect((await deps.work.now()).next).toEqual({ kind: "working", auto: true, hoursAt: null });
        release();
        await deps.work.settled();

        expect(jobs[0]!.prompt).toContain("## Wishlist");
        expect(deps.store.builds(free.project.id)[0]!.auto).toBe(true);
        expect(deps.store.builds(mine.project.id)).toEqual([]);
        // Mine still waits for you; it was last touched an hour ago
        await scheduler.tick();
        expect((await deps.work.now()).next).toEqual({ kind: "waiting", projects: ["Mine"], changes: false });
    });

    test("when his session ends he looks again at once, so the when line doesn't keep saying he'll start", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler, signs } = scheduled(ye);
        addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        const { project } = addProject(deps, "Cafe", [await makeRepo()], [idea("Two")]);
        await scheduler.tick();
        await until(() => jobs.length === 1);
        // You start working in Cafe meanwhile: Two waits for you, without another minute's tick
        signs.set(project.id, { dirty: false, lastAt: noon().getTime() });
        deps.work.stop();
        release();
        await deps.work.settled();
        let next = (await deps.work.now()).next;
        for (let i = 0; i < 100 && next.kind !== "waiting"; i++) {
            await Bun.sleep(10);
            next = (await deps.work.now()).next;
        }
        expect(next).toEqual({ kind: "waiting", projects: ["Cafe"], changes: false });
    });

    test("one change at a time: the next build in a project waits for your review of the last, other projects go on", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler } = scheduled(ye);
        const shop = addProject(deps, "Shop", [await makeRepo()], [idea("Funnel analytics"), idea("Search")]);
        await scheduler.tick();
        await until(() => jobs.length === 1);
        release();
        await deps.work.settled();
        expect(jobs.map((j) => j.prompt.match(/^## (.+)$/m)![1])).toEqual(["Funnel analytics"]);
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();
        expect((await deps.work.now()).next).toEqual({ kind: "review", projects: [{ project: "Shop", title: "Funnel analytics" }] });

        // Another project goes on meanwhile
        addProject(deps, "Cafe", [await makeRepo()], [idea("Menu")]);
        await scheduler.tick();
        await until(() => jobs.length === 2);
        expect(jobs[1]!.prompt).toContain("## Menu");
        release();
        await deps.work.settled();

        // Declined: Search is next in Shop
        const review = deps.store.reviews(["waiting"]).find((r) => r.projectId === shop.project.id)!;
        await deps.reviews.decline(review.id, false);
        await until(() => jobs.length === 3);
        expect(jobs[2]!.prompt).toContain("## Search");
        release();
        await deps.work.settled();
    });

    test("the active window: older signs don't count, and a project can set its own", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler, signs } = scheduled(ye);
        const { project } = addProject(deps, "Mine", [await makeRepo()], [idea("One")]);
        signs.set(project.id, { dirty: false, lastAt: noon().getTime() - HOUR });
        deps.config.setForProject(project.id, "auto.activeHours", 0.5);
        await scheduler.tick();
        await until(() => jobs.length === 1);
        release();
        await deps.work.settled();
        expect(jobs).toHaveLength(1);
    });

    test("a project that doesn't allow it is left alone", async () => {
        const { ye, jobs } = gatedYe();
        const { deps, scheduler } = scheduled(ye);
        const { project } = addProject(deps, "Mine", [await makeRepo()], [idea("One")]);
        deps.config.setForProject(project.id, "auto.allowed", false);
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();
        expect(jobs).toEqual([]);
        expect((await deps.work.now()).next).toEqual({ kind: "nothing" });
    });

    test("a project that's yours by day: nothing there until the night", async () => {
        const { ye, jobs } = gatedYe();
        const { deps, scheduler } = scheduled(ye);
        const { project } = addProject(deps, "Mine", [await makeRepo()], [idea("One")]);
        deps.config.setForProject(project.id, "auto.daytime", false);
        await scheduler.tick();
        expect(jobs).toEqual([]);
        const night = new Date(noon());
        night.setHours(22, 0, 0, 0);
        expect((await deps.work.now()).next).toEqual({ kind: "at", at: night.toISOString() });
    });

    test("dreams about a project not dreamt about lately, as his own", async () => {
        const { deps, scheduler } = scheduled();
        const dir = mkdtempSync(join(tmpdir(), "heytimothy-dream-"));
        writeFileSync(join(dir, "README.md"), "# A project\n");
        const p = deps.store.createProject({ name: "Never dreamt", codeFolders: [dir], docFolders: [], people: [] });
        dario.play([{ reply: [toolUse("a", "submit_proposals", { proposals: [{ title: "An idea", what: "W", why: "Y", kind: "fix", size: "XS" }] })] }]);
        await scheduler.tick();
        await deps.work.settled();
        expect(deps.store.dreamRuns(p.id)[0]).toMatchObject({ status: "done", auto: true });
        // Dreamt just now: the next one is due in a day
        await scheduler.tick();
        expect((await deps.work.now()).next).toMatchObject({ kind: "at" });
    });

    test("a low battery stops his own session like Stop; nothing permanent is set", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler, setBattery } = scheduled(ye);
        addProject(deps, "Shop", [await makeRepo()], [idea("One"), idea("Two")]);
        setBattery({ onPower: false, percent: 80 });
        await scheduler.tick();
        await until(() => jobs.length === 1);
        setBattery({ onPower: false, percent: 30 });
        await scheduler.tick();
        expect(deps.work.current()).toMatchObject({ auto: true, stopping: true });
        release();
        await deps.work.settled();
        expect(jobs).toHaveLength(1);
        expect(deps.work.paused()).toBe(false);
        expect((await deps.work.now()).next).toEqual({ kind: "battery", percent: 30 });
    });

    // Builds are stamped with the real time, so this runs only when that's daytime too
    const hour = new Date().getHours();
    test.if(hour >= 8 && hour < 21)("the daytime limit ends his session between builds", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler } = scheduled(ye, { auto: { enabled: true, daytimeCap: 1 } });
        addProject(deps, "Shop", [await makeRepo()], [idea("One"), idea("Two")]);
        await scheduler.tick();
        await until(() => jobs.length === 1);
        release();
        await deps.work.settled();
        expect(jobs).toHaveLength(1);
        expect((await deps.work.now()).next).toMatchObject({ kind: "capped", done: 1, cap: 1 });
    });

    test("off, he only works when you start him; the Start buttons ignore all of this", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler, signs, setBattery } = scheduled(ye, { auto: { enabled: false } });
        const { project } = addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();
        expect((await deps.work.now()).next).toEqual({ kind: "manual" });

        // Switched on, but every reason to hold back at once: you're in it, a low battery, paused, the limit reached, outside his hours
        deps.config.setCentral("auto.enabled", true);
        deps.config.setCentral("auto.daytimeCap", 0);
        deps.config.setCentral("auto.fromHour", 2);
        deps.config.setCentral("auto.toHour", 3);
        signs.set(project.id, { dirty: false, lastAt: Date.now() });
        setBattery({ onPower: false, percent: 5 });
        deps.work.pause(null);
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();

        expect((await call(deps, "/now/start", { kind: "work" })).status).toBe(200);
        await until(() => jobs.length === 1);
        await scheduler.tick();
        // He doesn't stop what you started
        expect(deps.work.current()).toEqual({ kind: "work", stopping: false, auto: false });
        release();
        await deps.work.settled();
        expect(deps.store.builds(project.id)[0]!.auto).toBe(false);
        expect(deps.store.autoStarts("2000-01-01T00:00:00Z", "2100-01-01T00:00:00Z")).toBe(0);
    });

    test("keeps the Mac awake while any session runs", async () => {
        const { ye, jobs, release } = gatedYe();
        const deps = testDeps({}, "t", ye);
        let held = 0;
        const work = new WorkService(deps.store, deps.config, deps.freeze, deps.builds, () => {
            held++;
            return () => held--;
        });
        addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        await work.start("work");
        await until(() => jobs.length === 1);
        expect(held).toBe(1);
        release();
        await work.settled();
        expect(held).toBe(0);
    });
});
