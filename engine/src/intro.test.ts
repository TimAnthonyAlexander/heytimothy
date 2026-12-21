import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { usualHours, workHabits } from "./habits.ts";
import { introOffered } from "./intro.ts";
import { Scheduler } from "./schedule.ts";
import { handle } from "./server.ts";
import type { SignReader } from "./signs.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario, toolUse, type FakeStep } from "./testing/fakeDario.ts";

const dario = new FakeDario();
afterAll(() => dario.stop());

const DAY = 86_400_000;

/** A repo whose commits were made at `times` (local), by you unless `by` says otherwise */
async function repoWith(commits: (Date | { at: Date; by?: string })[]): Promise<string> {
    const repo = join(realpathSync(mkdtempSync(join(tmpdir(), "heytimothy-habits-"))), "repo");
    await $`git init -q -b main ${repo}`.quiet();
    await $`git config user.email you@x && git config user.name You && git config commit.gpgsign false`.cwd(repo).quiet();
    for (const [i, x] of commits.entries()) {
        const c = x instanceof Date ? { at: x, by: undefined } : x;
        writeFileSync(join(repo, `f${i}.txt`), String(i));
        const date = `@${Math.floor(c.at.getTime() / 1000)} +0000`;
        const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_AUTHOR_EMAIL: c.by ?? "you@x", GIT_AUTHOR_NAME: "Someone" };
        await $`git add -A && git commit -qm c${i}`.cwd(repo).env(env).quiet();
    }
    return repo;
}

/** `days` ago at `hour`:30, local time */
const ago = (days: number, hour: number) => {
    const d = new Date(Date.now() - days * DAY);
    d.setHours(hour, 30, 0, 0);
    return d;
};

let deps: ReturnType<typeof testDeps>;
beforeEach(() => {
    deps = testDeps({ dario: { baseUrl: dario.url } });
});

const call = async (path: string, body?: unknown) => {
    const res = await handle(
        new Request(`http://127.0.0.1${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }),
        deps,
    );
    return { status: res.status, body: (await res.json()) as any };
};

const noSigns: SignReader = { look: async () => {}, of: async () => ({ dirty: false, lastAt: 0 }), forget: () => {} };

describe("habits from git", () => {
    test("your commits by weekday and hour, the hours you usually work, and how quiet each project is", async () => {
        const evenings = [1, 2, 3, 4, 5, 6, 8, 9].flatMap((d) => [ago(d, 20), ago(d, 23)]);
        const busy = await repoWith([...evenings, { at: ago(2, 4), by: "simon@x" }, { at: ago(200, 10) }]);
        const quiet = await repoWith([{ at: ago(38, 15) }]);
        const a = deps.store.createProject({ name: "Lairner", codeFolders: [busy], docFolders: [], people: [] });
        const b = deps.store.createProject({ name: "Ollie", codeFolders: [quiet], docFolders: [], people: [] });
        // His own build committed as you: not yours
        const run = deps.store.startDreamRun(a.id);
        deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: [{ title: "T", what: "W", why: "Y", kind: "fix", size: "S", urgent: false }] });
        const build = deps.store.startBuild({ proposalId: deps.store.proposals(a.id)[0]!.id, projectId: a.id, branch: "b", model: "m" });
        deps.store.db.query("UPDATE build SET started_at = $s, finished_at = $f WHERE id = $id").run({ id: build.id, s: new Date(ago(1, 23).getTime() - 60_000).toISOString(), f: new Date(ago(1, 23).getTime() + 60_000).toISOString() });

        const h = await workHabits(deps.store, deps.store.listProjects());
        expect(h.yoursOnly).toBe(true);
        const lairner = h.projects.find((p) => p.projectId === a.id)!;
        // 16 evenings, minus the one during his build; Simon's and the one from 200 days ago don't count
        expect(lairner.commits).toBe(15);
        expect(lairner.byHour[20]).toBe(8);
        expect(lairner.byHour[23]).toBe(7);
        expect(lairner.byHour[4]).toBe(0);
        expect(lairner.byWeekday.reduce((x, y) => x + y, 0)).toBe(15);
        expect(lairner.usualHours).toEqual({ from: 20, to: 0 });
        const daysSince = (d: Date) => Math.floor((Date.now() - d.getTime()) / DAY);
        expect(lairner.lastCommitAt).toBe(ago(1, 20).toISOString());
        expect(lairner.quietDays).toBe(daysSince(ago(1, 20)));
        const ollie = h.projects.find((p) => p.projectId === b.id)!;
        expect(ollie).toMatchObject({ commits: 1, quietDays: daysSince(ago(38, 15)), lastCommitAt: ago(38, 15).toISOString(), usualHours: null });
        expect(h.usualHours).toEqual({ from: 20, to: 0 });
        expect(h.quietHours).toEqual({ from: 0, to: 20 });
    });

    test("usual hours wrap around midnight and need a few commits", () => {
        const byHour = new Array(24).fill(0);
        byHour[22] = 4;
        byHour[23] = 4;
        byHour[0] = 4;
        byHour[1] = 4;
        byHour[12] = 1;
        expect(usualHours(byHour)).toEqual({ from: 22, to: 2 });
        expect(usualHours(new Array(24).fill(0).map((_, i) => (i === 3 ? 2 : 0)))).toBeNull();
    });
});

describe("the intro", () => {
    const week = (over: Record<string, unknown> = {}): FakeStep => ({ reply: [toolUse("w", "propose_schedule", { days: "every_day", fromHour: 2, toHour: 22, daytimeCap: 3, ...over })] });
    const text = (t: string): FakeStep => ({ reply: [{ type: "text", text: t }] });

    test("is offered only before it's set up, and Not now puts it away for a while", async () => {
        expect(introOffered(deps.store, deps.config)).toBe(false);
        deps.store.createProject({ name: "Ollie", codeFolders: ["/tmp"], docFolders: [], people: [] });
        expect((await call("/now")).body.intro).toBe(true);
        const later = await call("/intro/later", {});
        expect(later.body.intro).toBe(false);
        expect(introOffered(deps.store, deps.config, new Date(Date.now() + 6 * DAY))).toBe(false);
        expect(introOffered(deps.store, deps.config, new Date(Date.now() + 8 * DAY))).toBe(true);
        // Set either way in Settings: it's set up
        deps.config.setCentral("auto.enabled", false);
        expect(introOffered(deps.store, deps.config, new Date(Date.now() + 8 * DAY))).toBe(false);
    });

    test("he opens with a week from your habits; nothing starts before your yes; yes applies it, keeps the pause, and Undo puts it all back", async () => {
        const repo = await repoWith([ago(1, 21), ago(2, 22)]);
        const lairner = deps.store.createProject({ name: "Lairner", codeFolders: [repo], docFolders: [], people: [] });
        const ollie = deps.store.createProject({ name: "Ollie", codeFolders: [repo], docFolders: [], people: [] });
        await deps.work.switchProject(ollie.id, false);
        deps.work.pause(new Date(Date.now() + DAY));

        dario.play([{ reply: [toolUse("w", "propose_schedule", { days: "every_day", fromHour: 2, toHour: 22, daytimeCap: 3, projects: [{ projectId: lairner.id, mode: "nights_only" }] })] }, text("You commit in the evenings. I'd work 2 AM to 10 PM, Lairner only at night.")]);
        const opened = await call("/talk/intro", { page: { path: "/now" } });
        expect(opened.status).toBe(200);
        const sent = JSON.stringify(dario.requests[0]!.messages[0]);
        expect(sent).toContain("get_work_habits gives right now");
        expect(sent).toContain("usualHours");
        expect(sent).toContain("quietDays");
        expect(JSON.stringify(dario.requests[0]!.system)).toContain("never switch working on your own on yourself");
        const messages = opened.body.conversation.messages;
        // The harness's note isn't shown: he speaks first
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({ role: "timothy", schedule: { days: "every_day", fromHour: 2, toHour: 22, daytimeCap: 3, state: "open" } });
        expect(messages[0].schedule.projects.find((p: { id: number }) => p.id === lairner.id)).toMatchObject({ mode: "nights_only", off: false });
        expect(messages[0].schedule.projects.find((p: { id: number }) => p.id === ollie.id)).toMatchObject({ mode: "any_time", off: true });

        // Nothing has changed, and he starts nothing on his own
        expect(deps.config.effective().auto.enabled).toBe(false);
        deps.work.resume();
        await new Scheduler(deps.store, deps.config, deps.work, { battery: async () => null, signs: noSigns }).tick();
        expect(deps.work.current()).toBeNull();
        expect((await call("/now")).body.next).toEqual({ kind: "manual" });
        deps.work.pause(new Date(Date.now() + DAY));

        const yes = await call(`/talk/schedules/${messages[0].id}`, { answer: "yes" });
        expect(yes.status).toBe(200);
        const after = yes.body.conversation.messages;
        expect(after.map((m: { role: string; text: string }) => [m.role, m.text.split(".")[0]])).toEqual([
            ["timothy", "You commit in the evenings"],
            ["you", "Yes, do it"],
            ["timothy", "Done"],
        ]);
        expect(after[0].schedule.state).toBe("yes");
        expect(after[2].text).toContain("You paused me until tomorrow at");
        expect(after[2].text).toContain("Ollie stays switched off.");
        expect(after[2].actions).toEqual([{ id: expect.any(Number), text: "Switched on working on my own", undoable: true, undone: false }]);
        expect(deps.config.effective().auto).toMatchObject({ enabled: true, fromHour: 2, toHour: 22, daytimeCap: 3 });
        expect(deps.config.effective(lairner.id).auto).toMatchObject({ allowed: true, daytime: false });
        expect(deps.work.paused()).toBe(true);
        expect(deps.store.getProject(ollie.id)!.off).toBe(true);
        expect((await call("/now")).body.intro).toBe(false);
        expect((await call(`/talk/schedules/${messages[0].id}`, { answer: "yes" })).status).toBe(409);

        await call(`/talk/actions/${after[2].actions[0].id}/undo`, {});
        expect(deps.config.effective().auto).toMatchObject({ enabled: false, fromHour: 0, toHour: 24 });
        expect(deps.config.describe(lairner.id).find((s) => s.path === "auto.daytime")).toMatchObject({ value: true, origin: "default" });
    });

    test("he changes the week when you object; the old one can't be answered, Not yet keeps him manual", async () => {
        deps.store.createProject({ name: "Ye", codeFolders: ["/tmp"], docFolders: [], people: [] });
        dario.play([week(), text("Every night from 2.")]);
        const first = (await call("/talk/intro", {})).body.conversation.messages[0];
        dario.play([week({ days: "weekdays" }), text("Weekdays then.")]);
        const view = (await call("/talk", { message: "Not on weekends" })).body.conversation;
        expect(view.messages[0].schedule.state).toBe("replaced");
        const second = view.messages.at(-1);
        expect(second.schedule).toMatchObject({ days: "weekdays", state: "open" });
        expect((await call(`/talk/schedules/${first.id}`, { answer: "yes" })).status).toBe(409);

        const no = await call(`/talk/schedules/${second.id}`, { answer: "not_yet" });
        expect(no.body.conversation.messages.at(-1).text).toContain("only work when you start me");
        expect(deps.config.effective().auto.enabled).toBe(false);
        expect((await call("/now")).body.intro).toBe(false);
    });

    test("he can't switch working on his own on himself before it's set up", async () => {
        dario.play([{ reply: [toolUse("a", "set_setting", { path: "auto.enabled", value: true })] }, text("I can't yet.")]);
        await call("/talk", { message: "Just switch it on" });
        const result = dario.requests[1]!.messages.at(-1)!.content[0] as { content: string; is_error?: boolean };
        expect(result.is_error).toBe(true);
        expect(result.content).toContain("propose_schedule");
        expect(deps.config.effective().auto.enabled).toBe(false);
    });
});
