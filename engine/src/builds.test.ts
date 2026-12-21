import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchFor, buildPrompt, changes } from "./builds.ts";
import { DEFAULT_BUILD_INSTRUCTIONS } from "./config/registry.ts";
import { Store } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { branchCommitReturn, makeRepo, sh } from "./testing/repo.ts";
import { parseSummary, type YeJob, type YeOutcome, type YeRunner } from "./ye.ts";

const done = (result = "Built it."): YeOutcome => ({ ok: true, result, sessionId: "s1", turns: 3, inputTokens: 100, outputTokens: 20 });

function setup(ye: YeRunner, codeFolders: string[]) {
    const deps = testDeps({}, "t", ye);
    const project = deps.store.createProject({ name: "Shop", codeFolders, docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, {
        ok: true,
        turns: 1,
        inputTokens: 0,
        outputTokens: 0,
        proposals: [{ title: "Add a wishlist", what: "A wishlist page.", why: "People ask.", kind: "feature", size: "S", urgent: false }],
    });
    const proposal = deps.store.proposals(project.id)[0]!;
    deps.store.decide(proposal.id, "go", "you");
    return { deps, project, proposal };
}

async function runBuild(ye: (job: YeJob, repo: string) => Promise<YeOutcome>) {
    const repo = await makeRepo();
    const { deps, proposal } = setup((job) => ye(job, repo), [repo]);
    const started = await deps.builds.start(proposal.id, { manual: true });
    await deps.builds.settled();
    return { repo, build: deps.store.getBuild(started.id)! };
}

describe("what counts as a change, for Pause work", () => {
    test("Ye's usual first looks around don't; edits, branch switches, tests and redirects do", () => {
        const bash = (command: string) => changes("Bash", { command });
        // Seen from Haiku at the start of real builds
        expect(bash("git status && git branch --show-current && git branch -a && ls -la && cat CLAUDE.md YE.md AGENTS.md README.md 2>/dev/null; cat cli.js; ls test* tests* 2>/dev/null")).toBe(false);
        expect(bash("find src test -type f | xargs ls -la; cat src/cli.js; echo ----; cat test/*/* test/* 2>/dev/null")).toBe(false);
        expect(bash("git --no-pager log --oneline -5 && git diff HEAD~1 2>&1 | head -50")).toBe(false);
        expect(bash("cat src/format.js; echo ----; bun test 2>&1 | tail -5")).toBe(true);
        expect(bash("git checkout -b timothy/2-reject")).toBe(true);
        expect(bash("git branch timothy/2")).toBe(true);
        expect(bash("echo hi > notes.md")).toBe(true);
        expect(bash("cat $(git rev-parse --show-toplevel)/x")).toBe(true);
        expect(bash("find . -name '*.tmp' -delete")).toBe(true);
        expect(changes("Bash", {})).toBe(true);
        expect(changes("Edit", { path: "a.ts" })).toBe(true);
        expect(changes("Write", { path: "a.ts" })).toBe(true);
        expect(changes("Read", { path: "a.ts" })).toBe(false);
        expect(changes("Grep", { pattern: "x" })).toBe(false);
    });
});

describe("builds", () => {
    test("Ye branches, commits and switches back: the build lists its branch, no problems", async () => {
        let seen: YeJob | null = null;
        const { repo, build } = await runBuild(async (job, repo) => {
            seen = job;
            await branchCommitReturn(repo, "timothy/1-add-a-wishlist");
            return done("Added a wishlist.");
        });
        expect(build.branch).toBe("timothy/1-add-a-wishlist");
        expect(seen!.prompt).toContain("`timothy/1-add-a-wishlist`");
        expect(seen!.cwd).toBe(repo);
        expect(build).toMatchObject({
            status: "done",
            problems: [],
            summary: "Added a wishlist.",
            yeSession: "s1",
            branches: [{ repo, branch: "timothy/1-add-a-wishlist", base: "main", commits: 1, existed: false }],
        });
    });

    test("the branch name and instructions come from the project's settings", async () => {
        const repo = await makeRepo();
        let prompt = "";
        const { deps, proposal, project } = setup(async (job) => {
            prompt = job.prompt;
            return done();
        }, [repo]);
        deps.config.setForProject(project.id, "build.branchName", "feature/HT-{id}-{title}");
        deps.config.setForProject(project.id, "build.instructions", "Work straight on main.");
        const b = await deps.builds.start(proposal.id, { manual: true });
        await deps.builds.settled();
        expect(b.branch).toBe("feature/HT-1-add-a-wishlist");
        expect(prompt).toContain("`feature/HT-1-add-a-wishlist`");
        expect(prompt).toContain("Work straight on main.");
        expect(prompt).not.toContain("Never commit to");
    });

    test("several repos: Ye's branches in each are found", async () => {
        const api = await makeRepo();
        const web = await makeRepo();
        const { deps, proposal } = setup(async () => {
            await branchCommitReturn(api, "timothy/1-add-a-wishlist");
            await branchCommitReturn(web, "timothy/1-add-a-wishlist");
            return done();
        }, [api, web]);
        const b = await deps.builds.start(proposal.id, { manual: true });
        await deps.builds.settled();
        expect(deps.store.getBuild(b.id)!.branches.map((x) => x.repo)).toEqual([api, web]);
    });

    test("what Ye left wrong is reported, not touched", async () => {
        const { repo, build } = await runBuild(async (_, repo) => {
            await sh(repo, "git switch -qc timothy/1-x && echo a > a.ts && git add -A && git commit -qm a && echo half > half.ts");
            return done();
        });
        expect(build.problems).toEqual([`${repo} is on timothy/1-x, not main.`, `${repo} has uncommitted changes.`]);
        expect((await sh(repo, "git branch --show-current").text()).trim()).toBe("timothy/1-x");
    });

    test("commits on a branch that already existed are listed as such", async () => {
        const { repo, build } = await runBuild(async (_, repo) => {
            await sh(repo, "echo x > x.ts && git add -A && git commit -qm x && git push -q origin main");
            return done();
        });
        expect(build).toMatchObject({ status: "done", problems: [], branches: [{ repo, branch: "main", base: "main", commits: 1, existed: true }] });
    });

    test("no commits anywhere: failed", async () => {
        const { build } = await runBuild(async () => done("Nothing to do."));
        expect(build).toMatchObject({ status: "failed", error: "Ye made no commits.", branches: [] });
    });

    test("Ye's own failure is kept, with whatever it committed", async () => {
        const { build } = await runBuild(async (_, repo) => {
            await branchCommitReturn(repo, "timothy/1-add-a-wishlist");
            return { ok: false, result: "", error: "Stopped after 90 minutes.", turns: 0, inputTokens: 0, outputTokens: 0 };
        });
        expect(build).toMatchObject({ status: "failed", error: "Stopped after 90 minutes." });
        expect(build.branches).toHaveLength(1);
    });

    test("refuses: uncommitted work, recently used, not Go, already building, no repo", async () => {
        const repo = await makeRepo();
        let release = () => {};
        const { deps, proposal, project } = setup(() => new Promise((r) => (release = () => r(done()))), [repo]);

        writeFileSync(join(repo, "mine.ts"), "mine");
        await expect(deps.builds.start(proposal.id, { manual: true })).rejects.toMatchObject({ code: "dirty" });
        expect(await deps.builds.check(proposal.id)).toBe(`${repo} has uncommitted changes. Commit or stash them first.`);
        await sh(repo, "rm mine.ts");
        expect(await deps.builds.check(proposal.id)).toBeNull();

        await expect(deps.builds.start(proposal.id, { manual: false })).rejects.toMatchObject({ code: "recently_used" });

        deps.store.decide(proposal.id, "deferred", "you");
        await expect(deps.builds.start(proposal.id, { manual: true })).rejects.toMatchObject({ code: "not_go" });
        deps.store.decide(proposal.id, "go", "you");

        await deps.builds.start(proposal.id, { manual: true });
        await expect(deps.builds.start(proposal.id, { manual: true })).rejects.toMatchObject({ code: "busy" });
        release();
        await deps.builds.settled();

        deps.store.updateProject(project.id, { name: "Shop", codeFolders: [mkdtempSync(join(tmpdir(), "plain-"))], docFolders: [], people: [] });
        await expect(deps.builds.start(proposal.id, { manual: true })).rejects.toMatchObject({ code: "no_repo" });
    });

    test("a build left running by a stopped engine is marked failed", () => {
        const store = new Store(":memory:");
        const p = store.createProject({ name: "X", codeFolders: [], docFolders: [], people: [] });
        const run = store.startDreamRun(p.id);
        store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: [{ title: "T", what: "W", why: "Y", kind: "fix", size: "XS", urgent: false }] });
        const b = store.startBuild({ proposalId: store.proposals(p.id)[0]!.id, projectId: p.id, branch: "timothy/1-t", model: "m" });
        store.failInterruptedBuilds();
        expect(store.getBuild(b.id)).toMatchObject({ status: "failed", error: "The engine stopped during this build." });
    });
});

describe("ye", () => {
    test("parses Ye's json summary", () => {
        const out = parseSummary(`noise\n${JSON.stringify({ ok: true, result: "done", sessionId: "abc", turns: 4, usage: { inputTokens: 10, cachedTokens: 90, outputTokens: 5, costUsd: 0 } })}\n`);
        expect(out).toEqual({ ok: true, result: "done", sessionId: "abc", turns: 4, inputTokens: 100, outputTokens: 5, cacheReadTokens: 90 });
        expect(parseSummary("not json")).toBeNull();
    });

    const project = { id: 1, name: "Shop", codeFolders: ["/code/api", "/code/web"], docFolders: ["/docs"], people: [], createdAt: "", off: false };
    const proposal = { id: 2, projectId: 1, dreamRunId: 1, title: "Dark mode!", what: "W", why: "Y", kind: "fix", size: "XS", urgent: false, status: "go", deferrals: 0, decidedAt: null, decidedBy: null, createdAt: "" } as const;

    test("the prompt names the branch, every folder and the owner's instructions; none, no section", () => {
        const p = buildPrompt(project, proposal, "timothy/2-t", DEFAULT_BUILD_INSTRUCTIONS);
        for (const s of ["`timothy/2-t`", "- /code/api", "- /code/web", "- /docs", "## The owner's instructions", "Don't push anything", "PROBLEM:"]) expect(p).toContain(s);
        expect(buildPrompt(project, proposal, "b", "  ")).not.toContain("instructions");
    });

    test("branch names fill in {id} and {title}", () => {
        expect(branchFor("timothy/{id}-{title}", proposal)).toBe("timothy/2-dark-mode");
        expect(branchFor("wip", proposal)).toBe("wip");
    });
});
