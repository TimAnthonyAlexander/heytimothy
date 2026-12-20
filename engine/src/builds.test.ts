import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { branchFor, buildPrompt } from "./builds.ts";
import { DEFAULT_BUILD_INSTRUCTIONS } from "./config/registry.ts";
import { handle } from "./server.ts";
import { Store } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { parseSummary, type YeJob, type YeOutcome, type YeRunner } from "./ye.ts";

const done = (result = "Built it."): YeOutcome => ({ ok: true, result, sessionId: "s1", turns: 3, inputTokens: 100, outputTokens: 20 });

/** A repo on main with one commit, pushed to a bare remote */
async function makeRepo(): Promise<string> {
    // The real path: git reports /private/var on macOS, not the /var symlink
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "heytimothy-build-")));
    const repo = join(dir, "repo");
    await $`git init -q --bare ${join(dir, "remote.git")} && git init -q -b main ${repo}`.quiet();
    await $`git config user.email t@t && git config user.name T && git config commit.gpgsign false`.cwd(repo).quiet();
    writeFileSync(join(repo, "app.ts"), "export const a = 1;\n");
    await $`git add -A && git commit -qm init && git remote add origin ${join(dir, "remote.git")} && git push -q origin main`.cwd(repo).quiet();
    return repo;
}

const sh = (cwd: string, cmd: string) => $`sh -c ${cmd}`.cwd(cwd).quiet();

// What a well-behaved Ye does in one repo
const branchCommitReturn = (repo: string, branch: string, file = "wish.ts") =>
    sh(repo, `git switch -qc ${branch} && echo 'export const w = 1;' > ${file} && git add -A && git commit -qm work && git switch -q main`);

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
        await sh(repo, "rm mine.ts");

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

    test("over the API: 202 with the build, 409 when a repo is dirty, builds on the project", async () => {
        const repo = await makeRepo();
        const { deps, proposal, project } = setup(async () => done(), [repo]);
        const call = (path: string, method = "GET") => handle(new Request(`http://127.0.0.1${path}`, { method, headers: { authorization: "Bearer t" } }), deps);
        writeFileSync(join(repo, "mine.ts"), "mine");
        const refused = await call(`/proposals/${proposal.id}/build`, "POST");
        expect(refused.status).toBe(409);
        expect(((await refused.json()) as { error: string }).error).toBe("dirty");
        await sh(repo, "rm mine.ts");
        expect((await call(`/proposals/${proposal.id}/build`, "POST")).status).toBe(202);
        await deps.builds.settled();
        const body = (await (await call(`/projects/${project.id}`)).json()) as { builds: { status: string }[] };
        expect(body.builds).toHaveLength(1);
    });
});

describe("ye", () => {
    test("parses Ye's json summary", () => {
        const out = parseSummary(`noise\n${JSON.stringify({ ok: true, result: "done", sessionId: "abc", turns: 4, usage: { inputTokens: 10, cachedTokens: 90, outputTokens: 5, costUsd: 0 } })}\n`);
        expect(out).toEqual({ ok: true, result: "done", sessionId: "abc", turns: 4, inputTokens: 100, outputTokens: 5 });
        expect(parseSummary("not json")).toBeNull();
    });

    const project = { id: 1, name: "Shop", codeFolders: ["/code/api", "/code/web"], docFolders: ["/docs"], people: [], createdAt: "" };
    const proposal = { id: 2, projectId: 1, dreamRunId: 1, title: "Dark mode!", what: "W", why: "Y", kind: "fix", size: "XS", urgent: false, status: "go", deferrals: 0, decidedAt: null, decidedBy: null, createdAt: "" } as const;

    test("the prompt names the branch, every folder and the owner's instructions; none, no section", () => {
        const p = buildPrompt(project, proposal, "timothy/2-t", DEFAULT_BUILD_INSTRUCTIONS);
        for (const s of ["`timothy/2-t`", "- /code/api", "- /code/web", "- /docs", "## The owner's instructions", "push that branch"]) expect(p).toContain(s);
        expect(buildPrompt(project, proposal, "b", "  ")).not.toContain("instructions");
    });

    test("branch names fill in {id} and {title}", () => {
        expect(branchFor("timothy/{id}-{title}", proposal)).toBe("timothy/2-dark-mode");
        expect(branchFor("wip", proposal)).toBe("wip");
    });
});
