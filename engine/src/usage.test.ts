import { afterAll, describe, expect, test } from "bun:test";
import { plan, Scheduler, type Candidate, type PlanFacts } from "./schedule.ts";
import { handle, type EngineDeps } from "./server.ts";
import type { Settings } from "./settings.ts";
import type { ProjectSigns, SignReader } from "./signs.ts";
import type { NewProposal, Project } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario } from "./testing/fakeDario.ts";
import { branchCommitReturn, makeRepo } from "./testing/repo.ts";
import { overBudget, reduceUsage, tokensToday, UNKNOWN, UsageService } from "./usage.ts";
import type { YeJob, YeOutcome, YeRunner } from "./ye.ts";

const HOUR = 3_600_000;
const NOW = 1_797_873_647_311;

// dario's answer as it really came, one seat stale (not used for 20 hours) and one fresh
const REAL = {
    generatedAt: NOW,
    paceMaxReadingAgeMs: 3_600_000,
    seats: [
        {
            provider: "claude",
            alias: "taa",
            status: "allowed_warning",
            windows: [
                { name: "5h", windowMinutes: 300, usedPercent: 0, resetAt: 1_797_819_600_000, resetInMs: 0 },
                { name: "7d", windowMinutes: 10080, usedPercent: 96, resetAt: 1_797_994_800_000, resetInMs: 121_152_689 },
            ],
            limitReached: null,
            readingAgeMs: 72_012_670,
            pace7d: null,
            pace7dReason: "stale-reading",
        },
        {
            provider: "claude",
            alias: "work",
            status: "allowed",
            windows: [
                { name: "5h", usedPercent: 28, resetAt: NOW + 4 * HOUR },
                { name: "7d", usedPercent: 37, resetAt: NOW + 100 * HOUR },
            ],
            limitReached: null,
            readingAgeMs: 663,
            pace7d: -24.2,
            pace7dReason: null,
        },
    ],
    summary: { claude: { seats: 2, withPace: 1, lead: "work" }, codex: { seats: 0, withPace: 0, lead: null } },
};

const seat = (alias: string, five: number, week: number, over: Record<string, unknown> = {}) => ({
    provider: "claude",
    alias,
    windows: [
        { name: "5h", usedPercent: five, resetAt: NOW + 2 * HOUR },
        { name: "7d", usedPercent: week, resetAt: NOW + 50 * HOUR },
    ],
    limitReached: null,
    readingAgeMs: 1000,
    pace7d: null,
    pace7dReason: null,
    ...over,
});

describe("dario's usage, reduced", () => {
    test("the real answer: the stale seat is unknown, the fresh one counts", () => {
        const u = reduceUsage(REAL, NOW);
        expect(u.seat).toBe("work");
        expect(u.fiveHour).toEqual({ usedPercent: 28, resetAt: new Date(NOW + 4 * HOUR).toISOString() });
        expect(u.week).toEqual({ usedPercent: 37, resetAt: new Date(NOW + 100 * HOUR).toISOString() });
        expect(u.seats.map((s) => [s.alias, s.stale, s.lead])).toEqual([
            ["taa", true, false],
            ["work", false, true],
        ]);
    });

    test("only stale readings: unknown, neither full nor empty", () => {
        const u = reduceUsage({ ...REAL, seats: [REAL.seats[0]] }, NOW);
        expect(u.fiveHour).toBeNull();
        expect(u.week).toBeNull();
        expect(u.seat).toBeNull();
        // Too old by age alone, too
        expect(reduceUsage({ seats: [seat("a", 10, 10, { readingAgeMs: 2 * HOUR })] }, NOW).fiveHour).toBeNull();
    });

    test("the seat with the most room in both windows, a passed reset as started over, a seat at its limit as full", () => {
        expect(reduceUsage({ seats: [seat("a", 10, 90), seat("b", 40, 50)] }, NOW).seat).toBe("b");
        const reset = reduceUsage({ seats: [{ ...seat("a", 80, 20), windows: [{ name: "5h", usedPercent: 80, resetAt: NOW - 1000 }] }] }, NOW);
        expect(reset.fiveHour).toEqual({ usedPercent: 0, resetAt: null });
        expect(reset.week).toBeNull();
        expect(reduceUsage({ seats: [seat("a", 30, 30, { limitReached: true })] }, NOW).fiveHour?.usedPercent).toBe(100);
        // A codex seat and nonsense are left out
        expect(reduceUsage({ seats: [{ ...seat("c", 1, 1), provider: "codex" }, 5] }, NOW).seats).toEqual([]);
        expect(reduceUsage("nope", NOW)).toEqual(UNKNOWN);
    });

    test("asked at most once a minute; no answer is unknown", async () => {
        let calls = 0;
        let body: unknown = REAL;
        let clock = NOW;
        const deps = testDeps();
        const usage = new UsageService(deps.config, async () => (calls++, body), () => clock);
        expect((await usage.read()).seat).toBe("work");
        await usage.read();
        expect(calls).toBe(1);
        body = null;
        clock += 61_000;
        expect(await usage.read()).toEqual(UNKNOWN);
        expect(calls).toBe(2);
    });
});

// ── The plan: blockers, leftover capacity, the budget ──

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
const limits: Settings["usage"] = { dayFiveHour: 70, nightFiveHour: 90, week: 85, leftover: true };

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
    limits,
    usage: null,
    ...over,
});

const win = (used: number, inHours: number, at = monday(12)) => ({ used, resetAt: at.getTime() + inHours * HOUR });

describe("your plan holds back what he starts on his own", () => {
    test("by day the 5-hour window above 70% holds him until it resets; at night 90%", () => {
        const resetAt = new Date(monday(12).getTime() + 2 * HOUR).toISOString();
        expect(plan(facts({ usage: { fiveHour: win(75, 2), week: win(10, 50) } }))).toEqual({ next: { kind: "window", used: 75, resetAt } });
        expect(plan(facts({ usage: { fiveHour: win(70, 2), week: null } })).start).toBeDefined();
        expect(plan(facts({ at: monday(23), usage: { fiveHour: win(75, 2, monday(23)), week: null } })).start).toBeDefined();
        expect(plan(facts({ at: monday(23), usage: { fiveHour: win(95, 2, monday(23)), week: null } })).next).toMatchObject({ kind: "window", used: 95 });
        // 100 at night: no limit
        expect(plan(facts({ at: monday(3), limits: { ...limits, nightFiveHour: 100 }, usage: { fiveHour: win(99, 1, monday(3)), week: null } })).start).toBeDefined();
    });

    test("the week above 85% holds him until it resets, and says so before the 5-hour window", () => {
        const resetAt = new Date(monday(12).getTime() + 80 * HOUR).toISOString();
        expect(plan(facts({ usage: { fiveHour: win(90, 1), week: win(86, 80) } }))).toEqual({ next: { kind: "week", used: 86, resetAt } });
    });

    test("unknown never holds him back", () => {
        expect(plan(facts({ usage: null })).start).toBeDefined();
        expect(plan(facts({ usage: { fiveHour: null, week: null } })).start).toBeDefined();
        // Without limits (older callers): nothing holds
        expect(plan(facts({ limits: undefined, usage: { fiveHour: win(99, 1), week: win(99, 9) } })).start).toBeDefined();
    });

    test("the pause, his hours and the rest still come first", () => {
        const full = { fiveHour: win(99, 1), week: win(99, 9) };
        expect(plan(facts({ paused: { until: null }, usage: full })).next.kind).toBe("paused");
        expect(plan(facts({ auto: { ...auto, fromHour: 22, toHour: 7 }, usage: full })).next.kind).toBe("at");
    });
});

describe("leftover capacity before a reset", () => {
    const spare = { fiveHour: win(30, 0.5), week: win(40, 90) };

    test("the 5-hour window resetting within the hour, under half used: one past the daytime limit", () => {
        expect(plan(facts({ autoStartsToday: 3 })).next.kind).toBe("capped");
        expect(plan(facts({ autoStartsToday: 3, usage: spare })).start).toBeDefined();
        expect(plan(facts({ autoStartsToday: 4, usage: spare })).next).toMatchObject({ kind: "capped", done: 4, cap: 4 });
        // Half used or more, or not that soon: nothing extra
        expect(plan(facts({ autoStartsToday: 3, usage: { fiveHour: win(50, 0.5), week: null } })).next.kind).toBe("capped");
        expect(plan(facts({ autoStartsToday: 3, usage: { fiveHour: win(10, 2), week: null } })).next.kind).toBe("capped");
        // No daytime work at all stays none; switched off in Settings, nothing extra
        expect(plan(facts({ auto: { ...auto, daytimeCap: 0 }, usage: spare })).next.kind).toBe("capped");
        expect(plan(facts({ autoStartsToday: 3, usage: spare, limits: { ...limits, leftover: false } })).next.kind).toBe("capped");
    });

    test("the week resetting within a day with lots left counts too", () => {
        expect(plan(facts({ autoStartsToday: 3, usage: { fiveHour: win(60, 3), week: win(40, 20) } })).start).toBeDefined();
        expect(plan(facts({ autoStartsToday: 3, usage: { fiveHour: win(60, 3), week: win(70, 20) } })).next.kind).toBe("capped");
    });

    test("a dream may come early, once half the wait is over", () => {
        const at = monday(12).getTime();
        const halfway = project(1, { dreamDueAt: at + 10 * HOUR, dreamEarlyAt: at - HOUR });
        expect(plan(facts({ projects: [halfway] })).next).toEqual({ kind: "at", at: new Date(at + 10 * HOUR).toISOString() });
        expect(plan(facts({ projects: [halfway], usage: spare })).start).toEqual({ kind: "dream", projects: [1] });
        expect(plan(facts({ projects: [project(1, { dreamDueAt: at + 20 * HOUR, dreamEarlyAt: at + HOUR })], usage: spare })).start).toBeUndefined();
    });
});

describe("the daily budget per project", () => {
    test("a project over its budget waits for tomorrow; others go on", () => {
        const spent = project(1, { builds: 1, overBudget: true });
        expect(plan(facts({ projects: [spent, project(2, { builds: 1 })] })).start).toEqual({ kind: "work", projects: [2] });
        expect(plan(facts({ projects: [spent] }))).toEqual({ next: { kind: "budget", projects: ["P1"], at: monday(0, 22).toISOString() } });
        // Something else due today comes first in the when line
        expect(plan(facts({ projects: [spent, project(2, { dreamDueAt: monday(15).getTime() })] })).next).toEqual({ kind: "at", at: monday(15).toISOString() });
        // Nothing to do there anyway: nothing said about the budget
        expect(plan(facts({ projects: [project(1, { overBudget: true })] })).next).toEqual({ kind: "nothing" });
    });

    test("counts his own builds, dreams and summaries today, cache reads at a tenth; yours apart", () => {
        const deps = testDeps();
        const p = deps.store.createProject({ name: "Shop", codeFolders: [], docFolders: [], people: [] });
        const call = (over: Record<string, unknown>) =>
            deps.store.recordLlmCall({ purpose: "dream", model: "m", inputTokens: 1000, outputTokens: 500, cacheReadTokens: 10_000, cacheWriteTokens: 200, durationMs: 1, ok: true, projectId: p.id, ...over });
        call({ auto: true });
        call({ auto: true, purpose: "summary" });
        call({ auto: false });
        call({ auto: true, projectId: null, purpose: "talk" });
        expect(tokensToday(deps.store, new Date())).toEqual([{ projectId: p.id, auto: 2 * 2700, yours: 2700 }]);
        expect(overBudget(deps.store, deps.config, p.id, new Date())).toBe(false);
        deps.config.setForProject(p.id, "budget.millionsPerDay", 0.005);
        expect(overBudget(deps.store, deps.config, p.id, new Date())).toBe(true);
        deps.config.setForProject(p.id, "budget.millionsPerDay", 0.006);
        expect(overBudget(deps.store, deps.config, p.id, new Date())).toBe(false);
    });
});

// ── In the engine: a fake dario's /usage, the scheduler and the gate ──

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

function addProject(deps: EngineDeps, name: string, codeFolders: string[], ideas: NewProposal[]): Project {
    const project = deps.store.createProject({ name, codeFolders, docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
    deps.store.proposals(project.id).forEach((p) => deps.store.decide(p.id, "go", "you"));
    return project;
}

const quiet: SignReader = { look: async () => {}, of: async (): Promise<ProjectSigns> => ({ dirty: false, lastAt: 0 }), forget: () => {} };

const noon = () => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    return d;
};

// Far enough ahead that the fake clock's noon is always before it
const usageOf = (five: number, week: number) => ({
    paceMaxReadingAgeMs: 3_600_000,
    seats: [
        {
            provider: "claude",
            alias: "work",
            windows: [
                { name: "5h", usedPercent: five, resetAt: Date.now() + 30 * HOUR },
                { name: "7d", usedPercent: week, resetAt: Date.now() + 60 * HOUR },
            ],
            limitReached: null,
            readingAgeMs: 500,
            pace7dReason: null,
        },
    ],
    summary: { claude: { lead: "work" } },
});

function scheduled(ye?: YeRunner) {
    const deps = testDeps({ auto: { enabled: true }, dario: { baseUrl: dario.url } }, "t", ye);
    const scheduler = new Scheduler(deps.store, deps.config, deps.work, { battery: async () => null, signs: quiet, clock: noon, usage: deps.work.usage! });
    return { deps, scheduler };
}

const get = (deps: EngineDeps, path: string) => handle(new Request(`http://127.0.0.1${path}`, { headers: { authorization: "Bearer t" } }), deps);

describe("the scheduler with dario's usage", () => {
    test("a full 5-hour window keeps him from starting; the Start button doesn't care", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler } = scheduled(ye);
        addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        dario.usage = usageOf(80, 20);
        await scheduler.tick();
        expect(deps.work.current()).toBeNull();
        const now = await deps.work.now();
        expect(now.next).toMatchObject({ kind: "window", used: 80 });
        expect(now.usage).toMatchObject({ fiveHour: { usedPercent: 80 }, week: { usedPercent: 20 }, seat: "work", limits: { fiveHour: 70, week: 85 } });

        await deps.work.start("work");
        await until(() => jobs.length === 1);
        release();
        await deps.work.settled();
        expect(deps.store.builds(deps.store.listProjects()[0]!.id)[0]!.auto).toBe(false);
    });

    test("no answer from dario never holds him back", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler } = scheduled(ye);
        addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        dario.usage = null;
        await scheduler.tick();
        await until(() => jobs.length === 1);
        release();
        await deps.work.settled();
        expect((await deps.work.now()).usage).toMatchObject({ fiveHour: null, week: null });
        // His build's tokens are his own, for its project
        const p = deps.store.listProjects()[0]!;
        expect(deps.store.db.query("SELECT project_id AS projectId, auto FROM llm_call WHERE purpose = 'build'").all()).toEqual([{ projectId: p.id, auto: 1 }]);
    });

    test("his own session asks again before each build and ends when the week is used up", async () => {
        const { ye, jobs, release } = gatedYe();
        const { deps, scheduler } = scheduled(ye);
        addProject(deps, "Shop", [await makeRepo()], [idea("One"), idea("Two")]);
        dario.usage = usageOf(10, 20);
        await scheduler.tick();
        await until(() => jobs.length === 1);
        dario.usage = usageOf(10, 90);
        deps.work.usage!.forget();
        release();
        await deps.work.settled();
        expect(jobs).toHaveLength(1);
        let next = (await deps.work.now()).next;
        for (let i = 0; i < 100 && next.kind !== "week"; i++) {
            await Bun.sleep(10);
            next = (await deps.work.now()).next;
        }
        expect(next).toMatchObject({ kind: "week", used: 90 });
    });

    test("a project over its daily budget gets nothing more from him today; GET /usage says so", async () => {
        const { ye, jobs } = gatedYe();
        const { deps, scheduler } = scheduled(ye);
        const p = addProject(deps, "Shop", [await makeRepo()], [idea("One")]);
        dario.usage = usageOf(10, 20);
        deps.config.setForProject(p.id, "budget.millionsPerDay", 1);
        deps.store.recordLlmCall({ purpose: "build", model: "m", inputTokens: 900_000, outputTokens: 200_000, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1, ok: true, projectId: p.id, auto: true });
        await scheduler.tick();
        expect(jobs).toEqual([]);
        expect((await deps.work.now()).next).toMatchObject({ kind: "budget", projects: ["Shop"] });
        const body = (await (await get(deps, "/usage")).json()) as { usage: { today: unknown[]; seat: string } };
        expect(body.usage.seat).toBe("work");
        expect(body.usage.today).toEqual([{ projectId: p.id, project: "Shop", auto: 1_100_000, yours: 0, budget: 1_000_000, over: true }]);
    });
});
