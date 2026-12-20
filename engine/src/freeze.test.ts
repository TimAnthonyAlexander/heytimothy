import { describe, expect, test } from "bun:test";
import { nextSlot, withinBar } from "./freeze.ts";
import { handle } from "./server.ts";
import type { NewProposal, Proposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";

const proposal = (over: Partial<NewProposal>): NewProposal => ({ title: "T", what: "W", why: "Y", kind: "feature", size: "S", urgent: false, ...over });

/** A project with proposals in it, as a dream would leave them */
function seed(deps: ReturnType<typeof testDeps>, list: NewProposal[], name = "P") {
    const project = deps.store.createProject({ name, codeFolders: [], docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: list });
    const byTitle = (title: string) => deps.store.proposals(project.id).find((p) => p.title === title)!;
    return { project, byTitle };
}

// Wednesday 2026-12-16, 10:00 local time
const WED = new Date(2026, 11, 16, 10, 0);
const at = (base: Date, hours: number) => new Date(base.getTime() + hours * 3_600_000);

describe("the bar", () => {
    test("each level lets through what it says, business never", () => {
        const fixXS = { kind: "fix", size: "XS" } as const;
        const fixM = { kind: "fix", size: "M" } as const;
        const featS = { kind: "feature", size: "S" } as const;
        const featL = { kind: "feature", size: "L" } as const;
        const biz = { kind: "business", size: "XS" } as const;
        expect([fixXS, fixM, featS, featL, biz].map((p) => withinBar(p, "nothing"))).toEqual([false, false, false, false, false]);
        expect([fixXS, fixM, featS, featL, biz].map((p) => withinBar(p, "minor_fixes"))).toEqual([true, false, false, false, false]);
        expect([fixXS, fixM, featS, featL, biz].map((p) => withinBar(p, "small_features"))).toEqual([true, false, true, false, false]);
        expect([fixXS, fixM, featS, featL, biz].map((p) => withinBar(p, "anything"))).toEqual([true, true, true, true, false]);
    });
});

describe("when the freeze opens", () => {
    test("the next slot is the coming weekday at the hour", () => {
        expect(nextSlot(WED, "sunday", 18)).toEqual(new Date(2026, 11, 20, 18, 0));
        expect(nextSlot(new Date(2026, 11, 20, 19, 0), "sunday", 18)).toEqual(new Date(2026, 11, 27, 18, 0));
        expect(nextSlot(new Date(2026, 11, 20, 17, 0), "sunday", 18)).toEqual(new Date(2026, 11, 20, 18, 0));
    });

    test("the tick opens it when due and closes it after its hours, the bar deciding what was left open", () => {
        const deps = testDeps({ freeze: { autoCloseHours: 6 } });
        // Last Sunday's freeze happened; a missed one would rightly open late
        const lastSunday = new Date(2026, 11, 13, 18, 0);
        deps.store.startFreeze(lastSunday.toISOString(), at(lastSunday, 1).toISOString());
        deps.store.endFreeze(1, "you");
        const { byTitle } = seed(deps, [
            proposal({ title: "small fix", kind: "fix", size: "XS" }),
            proposal({ title: "big feature", kind: "feature", size: "L" }),
            proposal({ title: "pricing", kind: "business", size: "XS" }),
            proposal({ title: "you said go", kind: "feature", size: "L" }),
            proposal({ title: "you deferred", kind: "fix", size: "XS" }),
        ]);
        deps.freeze.tick(WED);
        expect(deps.store.openFreeze()).toBeNull();
        const sunday = new Date(2026, 11, 20, 18, 0);
        deps.freeze.tick(sunday);
        expect(deps.store.openFreeze()?.closesAt).toBe(at(sunday, 6).toISOString());

        deps.freeze.decide(byTitle("you said go").id, "go");
        deps.freeze.decide(byTitle("you deferred").id, "defer");
        deps.freeze.tick(at(sunday, 5));
        expect(deps.store.openFreeze()).not.toBeNull();
        deps.freeze.tick(at(sunday, 6));
        expect(deps.store.openFreeze()).toBeNull();

        const state = (title: string) => [byTitle(title).status, byTitle(title).decidedBy];
        expect(state("small fix")).toEqual(["go", "bar"]);
        expect(state("big feature")).toEqual(["deferred", null]);
        expect(state("pricing")).toEqual(["deferred", null]);
        expect(state("you said go")).toEqual(["go", "you"]);
        // Deferred by you stays deferred, even though the bar would have let it through
        expect(state("you deferred")).toEqual(["deferred", "you"]);
    });

    test("a fresh install waits for the coming slot", () => {
        const deps = testDeps();
        deps.freeze.tick(WED);
        expect(deps.store.openFreeze()).toBeNull();
        expect(deps.freeze.nextAt(WED)).toEqual(new Date(2026, 11, 20, 18, 0));
    });

    test("a freeze missed while the app was off opens as soon as it runs again", () => {
        const deps = testDeps();
        const lastSunday = new Date(2026, 11, 6, 18, 0);
        deps.store.startFreeze(lastSunday.toISOString(), at(lastSunday, 1).toISOString());
        deps.store.endFreeze(1, "you");
        deps.freeze.tick(WED);
        expect(deps.store.openFreeze()?.openedAt).toBe(WED.toISOString());
    });

    test("a freeze opened by hand a few days early counts as that week's", () => {
        const deps = testDeps();
        deps.freeze.open(new Date(2026, 11, 18, 9, 0));
        deps.freeze.close("you");
        expect(deps.freeze.nextAt(WED)).toEqual(new Date(2026, 11, 27, 18, 0));
    });

    test("postponing moves a coming freeze a day, and keeps an open one open a day longer", () => {
        const deps = testDeps();
        const before = deps.freeze.nextAt(WED);
        deps.freeze.postpone(WED);
        expect(deps.freeze.nextAt(WED).getTime() - before.getTime()).toBe(24 * 3_600_000);
        const open = deps.freeze.open(WED);
        deps.freeze.postpone(WED);
        expect(new Date(deps.store.openFreeze()!.closesAt).getTime() - new Date(open.closesAt).getTime()).toBe(24 * 3_600_000);
    });

    test("a project's own bar is the one that counts", () => {
        const deps = testDeps();
        const { project, byTitle } = seed(deps, [proposal({ title: "feature", kind: "feature", size: "S" })]);
        deps.config.setForProject(project.id, "freeze.bar", "small_features");
        deps.freeze.open(WED);
        deps.freeze.close("you");
        expect(byTitle("feature").status).toBe("go");
    });
});

describe("the freeze over the API", () => {
    const deps = testDeps();
    const call = (path: string, body?: unknown) =>
        handle(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }), deps);
    const { byTitle } = seed(deps, [proposal({ title: "a" }), proposal({ title: "b", urgent: true, kind: "fix" })], "Bricks");

    test("overview: what's waiting per project, the urgent ones, and when the next freeze opens", async () => {
        const body = (await (await call("/freeze")).json()) as { freeze: null; nextAt: string; projects: { bar: string; waiting: Proposal[] }[]; urgent: Proposal[] };
        expect(body.freeze).toBeNull();
        expect(typeof body.nextAt).toBe("string");
        expect(body.projects[0]!.bar).toBe("minor_fixes");
        expect(body.projects[0]!.waiting.map((p) => p.title)).toEqual(["a", "b"]);
        expect(body.urgent.map((p) => p.title)).toEqual(["b"]);
    });

    test("decisions: go, veto, undo, and not now for an urgent one", async () => {
        const go = (await (await call(`/proposals/${byTitle("a").id}/decision`, { decision: "go" })).json()) as { proposal: Proposal };
        expect(go.proposal).toMatchObject({ status: "go", decidedBy: "you" });
        await call(`/proposals/${byTitle("a").id}/decision`, { decision: "undo" });
        expect(byTitle("a")).toMatchObject({ status: "open", decidedBy: null });
        await call(`/proposals/${byTitle("b").id}/decision`, { decision: "not_now" });
        expect(byTitle("b").urgent).toBe(false);
        expect((await call(`/proposals/${byTitle("a").id}/decision`, { decision: "maybe" })).status).toBe(409);
        expect((await call(`/proposals/99999/decision`, { decision: "go" })).status).toBe(404);
    });

    test("open, close, and refusing to open twice", async () => {
        expect((await call("/freeze/open", {})).status).toBe(200);
        expect((await call("/freeze/open", {})).status).toBe(409);
        const open = (await (await call("/freeze")).json()) as { freeze: { id: number } | null };
        expect(open.freeze).not.toBeNull();
        expect((await call("/freeze/close", {})).status).toBe(200);
        expect((await call("/freeze/close", {})).status).toBe(409);
    });
});
