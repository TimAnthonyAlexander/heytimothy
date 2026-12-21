import { describe, expect, test } from "bun:test";
import { handle } from "./server.ts";
import type { BuiltBranch, Freeze, NewProposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { branchCommitReturn, makeRepo, sh } from "./testing/repo.ts";
import { gitMerged, tryIt, week, weekSpans, type MergeCheck } from "./weeks.ts";

// Sunday 2026-12-13, 18:00 local time, and days from there
const SUN = new Date(2026, 11, 13, 18, 0);
const day = (n: number, hours = 0) => new Date(SUN.getTime() + n * 86_400_000 + hours * 3_600_000).toISOString();
// A week ends a millisecond past its freeze's close
const past = (iso: string) => new Date(Date.parse(iso) + 1).toISOString();
const freeze = (id: number, openedAt: string, closedAt: string | null): Freeze => ({ id, openedAt, closesAt: closedAt ?? openedAt, closedAt, closedBy: closedAt ? "auto" : null });

describe("week boundaries", () => {
    test("nothing yet: no weeks; work but no freeze: one running week from the first dream", () => {
        expect(weekSpans([], null)).toEqual([]);
        expect(weekSpans([], day(-3))).toEqual([{ id: 1, start: day(-3), end: null, freezeId: null }]);
    });

    test("each closed freeze ends a week; the next begins at its close and runs until the next close", () => {
        const spans = weekSpans([freeze(2, day(7), day(8)), freeze(1, day(0), day(1))], day(-3));
        expect(spans).toEqual([
            { id: 1, start: day(-3), end: past(day(1)), freezeId: 1 },
            { id: 2, start: past(day(1)), end: past(day(8)), freezeId: 2 },
            // The running week gets the next freeze's id
            { id: 3, start: past(day(8)), end: null, freezeId: null },
        ]);
    });

    test("an open freeze belongs to the running week, which it will close", () => {
        const spans = weekSpans([freeze(1, day(0), day(1)), freeze(2, day(7), null)], day(-3));
        expect(spans.at(-1)).toEqual({ id: 2, start: past(day(1)), end: null, freezeId: 2 });
    });

    test("a freeze that closed before he ever worked: its week is the freeze itself", () => {
        expect(weekSpans([freeze(1, day(0), day(1))], day(3))[0]).toEqual({ id: 1, start: day(0), end: past(day(1)), freezeId: 1 });
        expect(weekSpans([freeze(1, day(0), day(1))], null)).toEqual([
            { id: 1, start: day(0), end: past(day(1)), freezeId: 1 },
            { id: 2, start: past(day(1)), end: null, freezeId: null },
        ]);
    });
});

describe("try it", () => {
    test("a heading, a bold line or a line with a colon starts the steps; the rest stays the summary", () => {
        const md = "Built dark mode.\n\n## How to try it\n1. Run `bun dev`\n2. Open Settings\n\n## Left undone\nIcons.";
        expect(tryIt(md)).toEqual({ steps: "1. Run `bun dev`\n2. Open Settings", rest: "Built dark mode.\n\n## Left undone\nIcons." });
        expect(tryIt("Done.\n\n**How to try it:**\n- Open /shop\n- Add a brick").steps).toBe("- Open /shop\n- Add a brick");
        expect(tryIt("Done.\nHow to try it: run `make demo` and open the app.").steps).toBe("run `make demo` and open the app.");
        expect(tryIt("Done.\n\n### Try it\nOpen it.\n\n**Notes**\nNone.")).toEqual({ steps: "Open it.", rest: "Done.\n\n**Notes**\nNone." });
    });

    test("without that part nothing is taken out; a sentence that only mentions trying isn't a heading", () => {
        expect(tryIt("Built it. Try it out by opening the shop.")).toEqual({ steps: null, rest: "Built it. Try it out by opening the shop." });
        expect(tryIt(null)).toEqual({ steps: null, rest: "" });
        expect(tryIt("## How to try it\n\n").steps).toBeNull();
    });
});

const idea = (over: Partial<NewProposal>): NewProposal => ({ title: "T", what: "W", why: "Y", kind: "feature", size: "S", urgent: false, ...over });

/** Two weeks of work: the first freeze closes on day 1, the second is open since day 7 */
function seeded() {
    const deps = testDeps();
    const { store } = deps;
    const db = store.db;
    const shop = store.createProject({ name: "Shop", codeFolders: [], docFolders: [], people: [] });
    const blog = store.createProject({ name: "Blog", codeFolders: [], docFolders: [], people: [] });
    store.createProject({ name: "Quiet", codeFolders: [], docFolders: [], people: [] });

    const dream = (projectId: number, at: string, ideas: NewProposal[], ok = true) => {
        const run = store.startDreamRun(projectId);
        store.finishDreamRun(run.id, { ok, error: ok ? undefined : "boom", turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
        db.query("UPDATE dream_run SET started_at = $at, finished_at = $at WHERE id = $id").run({ at, id: run.id });
        db.query("UPDATE proposal SET created_at = $at WHERE dream_run_id = $id").run({ at, id: run.id });
        return store.proposalsOfRun(run.id);
    };
    const decide = (id: number, status: "go" | "deferred" | "vetoed", by: "you" | "bar", at: string) =>
        db.query("UPDATE proposal SET status = $status, decided_by = $by, decided_at = $at WHERE id = $id").run({ id, status, by, at });
    const build = (proposalId: number, projectId: number, at: string, ok: boolean, summary?: string) => {
        const b = store.startBuild({ proposalId, projectId, branch: `timothy/${proposalId}`, model: "m" });
        store.finishBuild(b.id, { ok, error: ok ? undefined : "Ye made no commits.", summary, branches: ok ? [{ repo: "/r", branch: `timothy/${proposalId}`, base: "main", commits: 2, existed: false }] : [], problems: [], turns: 1, inputTokens: 0, outputTokens: 0 });
        db.query("UPDATE build SET started_at = $at, finished_at = $at WHERE id = $id").run({ at, id: b.id });
    };
    const tokens = (projectId: number, at: string, auto: boolean, input: number) => {
        store.recordLlmCall({ purpose: "build", model: "m", inputTokens: input, outputTokens: 0, cacheReadTokens: 1000, cacheWriteTokens: 0, durationMs: 1, ok: true, projectId, auto });
        db.query("UPDATE llm_call SET at = $at WHERE id = (SELECT MAX(id) FROM llm_call)").run({ at });
    };

    // Week 1: from the first dream until the first freeze closes
    const [a, b] = dream(shop.id, day(-3), [idea({ title: "Wishlist" }), idea({ title: "Fix cart", kind: "fix", size: "XS" })]);
    const f1 = store.startFreeze(day(0), day(1));
    decide(a!.id, "go", "you", day(0, 2));
    decide(b!.id, "go", "bar", day(1));
    db.query("UPDATE freeze SET closed_at = $at, closed_by = 'auto' WHERE id = $id").run({ at: day(1), id: f1.id });

    // Week 2: builds of last week's ideas, new ideas, a failed dream, tokens
    build(a!.id, shop.id, day(3), true, "Added a wishlist.\n\n## How to try it\n1. Open the shop\n2. Press the heart");
    build(b!.id, shop.id, day(4), false);
    const [c, d, e] = dream(shop.id, day(4), [idea({ title: "Gift cards" }), idea({ title: "Dark mode" }), idea({ title: "Coupons", kind: "business" })]);
    decide(c!.id, "go", "you", day(5));
    decide(d!.id, "vetoed", "you", day(5));
    void e;
    dream(blog.id, day(5), [], false);
    tokens(shop.id, day(3), true, 5000);
    tokens(shop.id, day(4), false, 300);
    tokens(shop.id, day(-2), true, 99999);
    store.startFreeze(day(7), day(8));
    return { deps, shop, blog, ids: { a: a!.id, b: b!.id, c: c!.id } };
}

const waitingAll: MergeCheck = async () => "waiting";

describe("what lands in a week", () => {
    test("the first week: its ideas, the freeze that closed it and what went ahead on the bar", async () => {
        const { deps, ids } = seeded();
        const w = (await week(deps, 1, new Date(day(6)), waitingAll))!;
        expect(w).toMatchObject({ id: 1, start: day(-3), end: past(day(1)), current: false, previous: null, next: 2 });
        expect(w.projects.map((p) => p.name)).toEqual(["Shop"]);
        expect(w.quiet).toEqual(["Blog", "Quiet"]);
        const shop = w.projects[0]!;
        expect(shop.ideas.map((i) => [i.title, i.status, i.decidedBy])).toEqual([
            ["Wishlist", "go", "you"],
            ["Fix cart", "go", "bar"],
        ]);
        expect(shop.wentAhead).toEqual([{ id: ids.b, title: "Fix cart" }]);
        expect(shop.builds).toEqual([]);
        expect(w.freeze).toMatchObject({ closedAt: day(1), closedBy: "auto", go: 1, wentAhead: 1 });
        // Tokens from before the first close
        expect(shop.tokens).toEqual({ auto: 99999 + 100, yours: 0 });
    });

    test("the running week: builds with their try-it steps and merge state, failed ones, new ideas, failed dreams, tokens", async () => {
        const { deps, ids } = seeded();
        const w = (await week(deps, "current", new Date(day(7, 2)), waitingAll))!;
        expect(w).toMatchObject({ id: 2, start: past(day(1)), end: null, current: true, previous: 1, next: null, freezeId: 2 });
        const shop = w.projects.find((p) => p.name === "Shop")!;
        expect(shop.builds.map((b) => [b.title, b.status, b.merge])).toEqual([
            ["Wishlist", "done", "waiting"],
            ["Fix cart", "failed", null],
        ]);
        expect(shop.builds[0]).toMatchObject({ proposalId: ids.a, branch: `timothy/${ids.a}`, commits: 2, summary: "Added a wishlist.", tryIt: "1. Open the shop\n2. Press the heart" });
        expect(shop.ideas.map((i) => i.title)).toEqual(["Gift cards", "Dark mode", "Coupons"]);
        expect(shop.tokens).toEqual({ auto: 5100, yours: 400 });
        const blog = w.projects.find((p) => p.name === "Blog")!;
        expect(blog.failedDreams).toEqual([{ at: day(5), error: "boom" }]);
        expect(w.quiet).toEqual(["Quiet"]);
    });

    test("the opening line's counts", async () => {
        const { deps } = seeded();
        const w = (await week(deps, "current", new Date(day(7, 2)), waitingAll))!;
        expect(w.totals).toEqual({
            ideas: 3,
            go: 1,
            goYou: 1,
            deferred: 0,
            vetoed: 1,
            open: 1,
            built: 1,
            // Wishlist was dreamt the week before
            builtFromWeek: 0,
            waiting: 1,
            merged: 0,
            parked: 0,
            failed: 1,
            failedDreams: 1,
            tokens: { auto: 5100, yours: 400 },
        });
    });

    test("a week that isn't there; nothing at all yet is an empty running week", async () => {
        const { deps } = seeded();
        expect(await week(deps, 42, new Date(), waitingAll)).toBeNull();
        const empty = (await week(testDeps(), "current", new Date(day(0)), waitingAll))!;
        expect(empty).toMatchObject({ current: true, projects: [], totals: { ideas: 0, built: 0 } });
        expect(typeof empty.opensAt).toBe("string");
    });

    test("over the API: the list newest first, one week, and 404", async () => {
        const { deps } = seeded();
        const call = (path: string) => handle(new Request(`http://127.0.0.1${path}`, { headers: { authorization: "Bearer t" } }), deps);
        const list = (await (await call("/weeks")).json()) as { weeks: { id: number; current: boolean; ideas: number; builds: number }[] };
        expect(list.weeks.map((w) => [w.id, w.current, w.ideas, w.builds])).toEqual([
            [2, true, 3, 2],
            [1, false, 2, 0],
        ]);
        expect(((await (await call("/weeks/1")).json()) as { week: { id: number } }).week.id).toBe(1);
        expect((await call("/weeks/current")).status).toBe(200);
        expect((await call("/weeks/9")).status).toBe(404);
    });
});

describe("merged or waiting", () => {
    test("a branch still apart waits; merged into its base it's merged; deleted it's gone", async () => {
        const repo = await makeRepo();
        await branchCommitReturn(repo, "timothy/1-w");
        const b: BuiltBranch = { repo, branch: "timothy/1-w", base: "main", commits: 1, existed: false };
        expect(await gitMerged(b)).toBe("waiting");
        await sh(repo, "git merge -q --ff-only timothy/1-w");
        // Asked again within the minute: the same answer, from the cache
        expect(await gitMerged(b)).toBe("waiting");
        expect(await gitMerged({ ...b, base: "main", branch: "timothy/1-w", repo: `${repo}/` })).toBe("merged");
        await sh(repo, "git branch -q -d timothy/1-w");
        expect(await gitMerged({ ...b, repo: `${repo}//` })).toBe("gone");
        expect(await gitMerged({ ...b, repo: "/nonexistent/repo" })).toBe("unknown");
    });
});
