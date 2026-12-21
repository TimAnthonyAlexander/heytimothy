import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changedPaths, putBackBlocked, stashFiles } from "./aside.ts";
import { Scheduler } from "./schedule.ts";
import { handle, type EngineDeps } from "./server.ts";
import type { ProjectSigns, SignReader } from "./signs.ts";
import type { NewProposal, Project, Proposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { branchCommitReturn, makeRepo, sh } from "./testing/repo.ts";
import { findSession, type YeJob, type YeOutcome, type YeRunner } from "./ye.ts";

const DAY = 86_400_000;
const done: YeOutcome = { ok: true, result: "Done.", turns: 1, inputTokens: 0, outputTokens: 0 };
const idea = (title: string): NewProposal => ({ title, what: "W", why: "Y", kind: "feature", size: "S", urgent: false });

/** A file in `repo` last changed `ago` ms ago */
function changeAgo(repo: string, file: string, ago: number, text = "mine") {
    writeFileSync(join(repo, file), text);
    const t = new Date(Date.now() - ago);
    utimesSync(join(repo, file), t, t);
}

function addProject(deps: EngineDeps, codeFolders: string[], ideas: NewProposal[] = []): { project: Project; proposals: Proposal[] } {
    const project = deps.store.createProject({ name: "Shop", codeFolders, docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
    const proposals = deps.store.proposals(project.id).reverse();
    proposals.forEach((p) => deps.store.decide(p.id, "go", "you"));
    return { project, proposals };
}

/** What a well-behaved builder does when told to set changes aside: the stash command from its prompt, then its own branch */
const stashingYe =
    (jobs: YeJob[]): YeRunner =>
    async (job) => {
        jobs.push(job);
        const stash = job.prompt.match(/`(git stash push [^`]+)`/)?.[1];
        if (stash) await sh(job.cwd, stash);
        await branchCommitReturn(job.cwd, `timothy/${jobs.length}`, `f${jobs.length}.ts`);
        return done;
    };

const call = (deps: EngineDeps, path: string, body?: unknown) =>
    handle(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }), deps);

describe("reading git", () => {
    test("the changed paths in git status, renames by their new name", () => {
        const z = ["1 .M N... 100644 100644 100644 abc abc src/app.ts", "2 R. N... 100644 100644 100644 abc abc R100 new name.ts", "old.ts", "? notes/todo.md", ""].join("\0");
        expect(changedPaths(z)).toEqual(["src/app.ts", "new name.ts", "notes/todo.md"]);
    });

    test("what's in a stash: edits with their lines, binaries, and new files", () => {
        expect(stashFiles("3\t1\tsrc/app.ts\n-\t-\tlogo.png\n", "notes.md\n")).toEqual([
            { path: "src/app.ts", added: 3, removed: 1, new: false },
            { path: "logo.png", added: null, removed: null, new: false },
            { path: "notes.md", added: null, removed: null, new: true },
        ]);
        expect(stashFiles("", "")).toEqual([]);
    });

    test("a stopped Ye's session is found on disk, by its folder and when it began", () => {
        const home = mkdtempSync(join(tmpdir(), "heytimothy-ye-"));
        const project = (id: string, cwd: string, sessions: string[]) => {
            mkdirSync(join(home, "projects", id, "sessions"), { recursive: true });
            writeFileSync(join(home, "projects", id, "meta.json"), JSON.stringify({ originalCwd: cwd }));
            for (const s of sessions) writeFileSync(join(home, "projects", id, "sessions", `${s}.jsonl`), "{}\n");
        };
        const since = Date.now() - 1000;
        project("a", "/work/shop", ["s1"]);
        project("b", "/work/blog", ["s2"]);
        expect(findSession(home, "/work/shop", since)).toBe("s1");
        expect(findSession(home, "/work/shop/app", since)).toBe("s1");
        expect(findSession(home, "/work/shop", Date.now() + 60_000)).toBeUndefined();
        expect(findSession(home, "/elsewhere", since)).toBeUndefined();
    });
});

describe("old uncommitted changes", () => {
    test("asked about once they're older than the setting and work waits; a fingerprint remembers your answer until they change", async () => {
        const deps = testDeps();
        const repo = await makeRepo();
        const { project } = addProject(deps, [repo]);
        changeAgo(repo, "mine.ts", 3 * DAY);
        changeAgo(repo, "app.ts", 4 * DAY, "export const a = 2;\n");

        expect(await deps.aside.consider(project, Date.now(), false)).toBe(false);
        expect(deps.aside.questions()).toEqual([]);
        expect(await deps.aside.consider(project, Date.now(), true)).toBe(false);
        const [q] = deps.aside.questions();
        expect(q).toMatchObject({ projectId: project.id, project: "Shop" });
        expect(Math.round((Date.now() - Date.parse(q!.since)) / DAY)).toBe(3);

        // The same again: same fingerprint
        await deps.aside.consider(project, Date.now(), true);
        expect(deps.aside.questions()[0]!.fingerprint).toBe(q!.fingerprint);

        expect((await call(deps, `/projects/${project.id}/changes`, { answer: "leave", fingerprint: q!.fingerprint })).status).toBe(200);
        expect(await deps.aside.consider(project, Date.now(), true)).toBe(false);
        expect(deps.aside.questions()).toEqual([]);

        // They changed: asked again (still old enough)
        changeAgo(repo, "mine.ts", 2 * DAY, "mine, edited");
        await deps.aside.consider(project, Date.now(), true);
        expect(deps.aside.questions()[0]!.fingerprint).not.toBe(q!.fingerprint);

        // Fresh work isn't asked about; nor anything when the project says never touch
        changeAgo(repo, "mine.ts", 0, "today");
        await deps.aside.consider(project, Date.now(), true);
        expect(deps.aside.questions()).toEqual([]);
        changeAgo(repo, "mine.ts", 3 * DAY);
        deps.config.setForProject(project.id, "auto.oldChanges", "never_touch");
        await deps.aside.consider(project, Date.now(), true);
        expect(deps.aside.questions()).toEqual([]);
        deps.config.setForProject(project.id, "auto.oldChanges", null);
        deps.config.setForProject(project.id, "auto.staleAfterHours", 96);
        await deps.aside.consider(project, Date.now(), true);
        expect(deps.aside.questions()).toEqual([]);
    });

    test("put aside: the build may start over them and tells Ye to stash them first; the stash is kept for later", async () => {
        const jobs: YeJob[] = [];
        const deps = testDeps({}, "t", stashingYe(jobs));
        const repo = await makeRepo();
        const { project, proposals } = addProject(deps, [repo], [idea("Wishlist")]);
        changeAgo(repo, "mine.ts", 3 * DAY);
        changeAgo(repo, "app.ts", 3 * DAY, "export const a = 2;\nexport const b = 3;\n");
        expect(await deps.builds.check(proposals[0]!.id)).toContain("has uncommitted changes");

        await deps.aside.consider(project, Date.now(), true);
        const { fingerprint } = deps.aside.questions()[0]!;
        deps.aside.answer(project.id, fingerprint, "aside");
        expect(await deps.builds.check(proposals[0]!.id)).toBeNull();
        // Changed after you answered: the answer no longer covers them
        changeAgo(repo, "mine.ts", 3 * DAY, "other");
        expect(await deps.builds.check(proposals[0]!.id)).toContain("has uncommitted changes");
        changeAgo(repo, "mine.ts", 3 * DAY);
        await deps.aside.consider(project, Date.now(), true);
        deps.aside.answer(project.id, deps.aside.questions()[0]!.fingerprint, "aside");

        await deps.builds.start(proposals[0]!.id, { manual: true });
        await deps.builds.settled();
        const message = jobs[0]!.prompt.match(/-m "([^"]+)"/)![1]!;
        expect(message).toMatch(/^Hey Timothy: your changes from [A-Z][a-z]{2} \d{1,2}, set aside to build Wishlist$/);
        expect(jobs[0]!.prompt).toContain(`## First, set the owner's old changes aside`);
        expect(jobs[0]!.prompt).toContain(`- ${repo}`);
        expect(deps.store.latestBuild(proposals[0]!.id)).toMatchObject({ status: "done", problems: [] });

        const [stash] = (await deps.work.now()).stashes;
        expect(stash).toMatchObject({ projectId: project.id, project: "Shop", repo, state: "aside" });
        expect(stash!.files).toEqual([
            { path: "app.ts", added: 2, removed: 1, new: false },
            { path: "mine.ts", added: null, removed: null, new: true },
        ]);
        expect(existsSync(join(repo, "mine.ts"))).toBe(false);
        // The answer was used up
        expect(await deps.aside.allowed(project)).toBeNull();
    });

    test("put back only on your branch with a clean tree; a short chores run pops exactly that stash, or reports a conflict", async () => {
        const jobs: YeJob[] = [];
        let pop = true;
        const deps = testDeps({}, "t", async (job) => {
            if (job.prompt.startsWith("Put the owner's")) {
                jobs.push(job);
                if (!pop) return { ...done, result: "It clashed.\nCONFLICT: app.ts" };
                await sh(job.cwd, `git stash pop ${job.prompt.match(/`git stash pop (stash@\{\d+\})`/)![1]}`);
                return done;
            }
            return stashingYe([])(job);
        });
        const repo = await makeRepo();
        const { project, proposals } = addProject(deps, [repo], [idea("Wishlist")]);
        changeAgo(repo, "mine.ts", 3 * DAY);
        await deps.aside.consider(project, Date.now(), true);
        deps.aside.answer(project.id, deps.aside.questions()[0]!.fingerprint, "aside");
        await deps.builds.start(proposals[0]!.id, { manual: true });
        await deps.builds.settled();
        // Another stash on top: "exactly that one" still finds it
        changeAgo(repo, "other.ts", 0);
        await sh(repo, "git stash push -u -m later");
        const [stash] = (await deps.work.now()).stashes;

        await sh(repo, "git switch -qc elsewhere");
        expect((await call(deps, `/stashes/${stash!.id}/back`, {})).status).toBe(409);
        await sh(repo, "git switch -q main");
        changeAgo(repo, "app.ts", 0, "dirty");
        const blocked = await call(deps, `/stashes/${stash!.id}/back`, {});
        expect(((await blocked.json()) as { detail: string }).detail).toBe(`${repo} has uncommitted changes.`);
        await sh(repo, "git checkout -- app.ts");

        pop = false;
        await deps.aside.putBack(stash!.id);
        expect((await deps.work.now()).stashes[0]!.state).toBe("putting_back");
        await deps.aside.settled(stash!.id);
        expect(jobs[0]!.model).toBe("claude-haiku-5-5");
        expect(jobs[0]!.prompt).toContain("stash@{1}");
        expect((await deps.work.now()).stashes[0]).toMatchObject({ state: "conflict", error: "CONFLICT: app.ts" });

        pop = true;
        await deps.aside.putBack(stash!.id);
        await deps.aside.settled(stash!.id);
        expect(existsSync(join(repo, "mine.ts"))).toBe(true);
        expect(deps.store.getStash(stash!.id)!.state).toBe("back");
        expect((await deps.work.now()).stashes).toEqual([]);
    });

    test("why changes can't go back", () => {
        const f = { repo: "/r", branch: "main", on: "main", clean: true, listed: true, building: false };
        expect(putBackBlocked(f)).toBeNull();
        expect(putBackBlocked({ ...f, listed: false })).toBe("Those changes aren't set aside anymore.");
        expect(putBackBlocked({ ...f, building: true })).toBe("Timothy is building there right now.");
        expect(putBackBlocked({ ...f, on: "timothy/1-x" })).toBe("/r is on timothy/1-x, not main.");
        expect(putBackBlocked({ ...f, clean: false })).toBe("/r has uncommitted changes.");
    });

    test("Keep them aside: not asked again", async () => {
        const deps = testDeps({}, "t", stashingYe([]));
        const repo = await makeRepo();
        const { project, proposals } = addProject(deps, [repo], [idea("Wishlist")]);
        changeAgo(repo, "mine.ts", 3 * DAY);
        await deps.aside.consider(project, Date.now(), true);
        deps.aside.answer(project.id, deps.aside.questions()[0]!.fingerprint, "aside");
        await deps.builds.start(proposals[0]!.id, { manual: true });
        await deps.builds.settled();
        const [stash] = (await deps.work.now()).stashes;
        expect((await call(deps, `/stashes/${stash!.id}/keep`, {})).status).toBe(200);
        expect((await deps.work.now()).stashes).toEqual([]);
    });
});

function fakeSigns(): SignReader & { set: (id: number, s: ProjectSigns) => void } {
    const signs = new Map<number, ProjectSigns>();
    return { look: async () => {}, of: async (p) => signs.get(p.id) ?? { dirty: false, lastAt: 0 }, forget: () => {}, set: (id, s) => signs.set(id, s) };
}

describe("on his own", () => {
    test("old changes keep him out until you say put them aside; then he builds there", async () => {
        const jobs: YeJob[] = [];
        const deps = testDeps({ auto: { enabled: true } }, "t", stashingYe(jobs));
        const signs = fakeSigns();
        const scheduler = new Scheduler(deps.store, deps.config, deps.work, { battery: async () => null, signs }, deps.aside);
        const repo = await makeRepo();
        const { project } = addProject(deps, [repo], [idea("Wishlist")]);
        changeAgo(repo, "mine.ts", 3 * DAY);
        signs.set(project.id, { dirty: true, lastAt: Date.now() - 3 * DAY });

        await scheduler.tick();
        expect(deps.work.current()).toBeNull();
        const now = await deps.work.now();
        expect(now.next).toEqual({ kind: "waiting", projects: ["Shop"], changes: true });
        expect(now.oldChanges).toHaveLength(1);

        await call(deps, `/projects/${project.id}/changes`, { answer: "aside", fingerprint: now.oldChanges[0]!.fingerprint });
        await scheduler.tick();
        await deps.work.settled();
        expect(jobs).toHaveLength(1);
        expect(jobs[0]!.prompt).toContain("git stash push --include-untracked");
        expect(deps.store.builds(project.id)[0]).toMatchObject({ status: "done", auto: true, problems: [] });
    });
});
