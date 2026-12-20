import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { buildPrompt } from "./builds.ts";
import { currentBranch, gitOk } from "./git.ts";
import { handle } from "./server.ts";
import { testDeps } from "./testing/deps.ts";
import { parseSummary, type YeJob, type YeOutcome, type YeRunner } from "./ye.ts";

const done = (result = "Built it."): YeOutcome => ({ ok: true, result, sessionId: "s1", turns: 3, inputTokens: 100, outputTokens: 20 });

/** A repo on main with one commit and a bare remote it's pushed to */
async function makeRepo(): Promise<string> {
    const dir = mkdtempSync(join(tmpdir(), "heytimothy-build-"));
    const repo = join(dir, "repo");
    await $`git init -q --bare ${join(dir, "remote.git")} && git init -q -b main ${repo}`.quiet();
    await $`git config user.email t@t && git config user.name T && git config commit.gpgsign false`.cwd(repo).quiet();
    writeFileSync(join(repo, "app.ts"), "export const a = 1;\n");
    await $`git add -A && git commit -qm init && git remote add origin ${join(dir, "remote.git")} && git push -q origin main`.cwd(repo).quiet();
    return repo;
}

const sh = (cwd: string, cmd: string) => $`sh -c ${cmd}`.cwd(cwd).quiet();

function setup(ye: YeRunner, repo: string) {
    const deps = testDeps({}, "t", ye);
    const project = deps.store.createProject({ name: "Shop", codeFolders: [repo], docFolders: [], people: [] });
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

async function runBuild(ye: YeRunner, repo?: string) {
    const r = repo ?? (await makeRepo());
    const { deps, proposal } = setup(ye, r);
    const started = await deps.builds.start(proposal.id, { manual: true });
    await deps.builds.settled();
    return { repo: r, deps, started, build: deps.store.getBuild(started.id)! };
}

describe("builds", () => {
    test("Ye commits on its branch; the user is back on main, untouched", async () => {
        let seen: YeJob | null = null;
        const { repo, build, started } = await runBuild(async (job) => {
            seen = job;
            await sh(job.cwd, "echo 'export const wish = 1;' > wish.ts && git add -A && git commit -qm wishlist");
            return done("Added a wishlist. Try /wishlist.");
        });
        expect(started.branch).toBe("timothy/1-add-a-wishlist");
        expect(seen!.prompt).toContain("Add a wishlist");
        expect(seen!.model).toBe(build.model);
        expect(build).toMatchObject({ status: "done", commits: 1, problems: [], summary: "Added a wishlist. Try /wishlist.", yeSession: "s1", turns: 3 });
        expect(await currentBranch(repo)).toBe("main");
        expect(await gitOk(repo, ["rev-parse", "main"])).toBe(build.baseSha);
        expect(await gitOk(repo, ["show", `${build.branch}:wish.ts`])).toContain("wish");
    });

    test("uncommitted leftovers are committed on the branch", async () => {
        const { repo, build } = await runBuild(async (job) => {
            await sh(job.cwd, "echo half > half.ts");
            return done();
        });
        expect(build).toMatchObject({ status: "done", commits: 1 });
        expect(build.problems[0]).toContain("uncommitted");
        expect(await gitOk(repo, ["status", "--porcelain"])).toBe("");
    });

    test("commits Ye made on main are moved aside and main is put back", async () => {
        const { repo, build } = await runBuild(async (job) => {
            await sh(job.cwd, "git switch -q main && echo x > x.ts && git add -A && git commit -qm oops");
            return done();
        });
        expect(await currentBranch(repo)).toBe("main");
        expect(await gitOk(repo, ["rev-parse", "main"])).toBe(build.baseSha);
        expect(build.problems.join(" ")).toContain("committed to main");
        expect(await gitOk(repo, ["show", `${build.branch}-on-main:x.ts`])).toBe("x");
        // The build branch itself got nothing
        expect(build).toMatchObject({ status: "failed", commits: 0, error: "Ye made no commits." });
    });

    test("a push is reported", async () => {
        const { build } = await runBuild(async (job) => {
            await sh(job.cwd, "echo y > y.ts && git add -A && git commit -qm y && git push -q origin HEAD");
            return done();
        });
        expect(build.problems.join(" ")).toContain("pushed");
    });

    test("no commits: failed, and the empty branch is removed", async () => {
        const { repo, build } = await runBuild(async () => done("Nothing to do."));
        expect(build).toMatchObject({ status: "failed", commits: 0, error: "Ye made no commits.", summary: "Nothing to do." });
        expect(await gitOk(repo, ["branch", "--list", "timothy/*"])).toBe("");
    });

    test("Ye failing still leaves the repo back on main", async () => {
        const { repo, build } = await runBuild(async (job) => {
            await sh(job.cwd, "echo z > z.ts && git add -A && git commit -qm z");
            return { ok: false, result: "", error: "Stopped after 90 minutes.", turns: 0, inputTokens: 0, outputTokens: 0 };
        });
        expect(build).toMatchObject({ status: "failed", commits: 1, error: "Stopped after 90 minutes." });
        expect(await currentBranch(repo)).toBe("main");
    });

    test("a second build of the same proposal gets its own branch", async () => {
        const repo = await makeRepo();
        const commit: YeRunner = async (job) => {
            await sh(job.cwd, `echo $RANDOM > r.ts && git add -A && git commit -qm r`);
            return done();
        };
        const { deps, proposal } = setup(commit, repo);
        await deps.builds.start(proposal.id, { manual: true });
        await deps.builds.settled();
        const second = await deps.builds.start(proposal.id, { manual: true });
        await deps.builds.settled();
        expect(second.branch).toBe("timothy/1-add-a-wishlist-2");
    });

    test("refuses: uncommitted work, not Go, already building, recently used, not a repo", async () => {
        const repo = await makeRepo();
        let release = () => {};
        const { deps, proposal, project } = setup(() => new Promise((r) => (release = () => r(done()))), repo);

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

    test("a build left running by a stopped engine is put back on restart", async () => {
        const repo = await makeRepo();
        const { deps, proposal, project } = setup(async () => done(), repo);
        const baseSha = await gitOk(repo, ["rev-parse", "HEAD"]);
        await sh(repo, "git switch -qc timothy/1-x && echo w > w.ts");
        deps.store.startBuild({ proposalId: proposal.id, projectId: project.id, repo, baseBranch: "main", baseSha, branch: "timothy/1-x", model: "m" });
        await deps.builds.recoverInterrupted();
        const b = deps.store.builds(project.id)[0]!;
        expect(b).toMatchObject({ status: "failed", commits: 1, error: "The engine stopped during this build." });
        expect(await currentBranch(repo)).toBe("main");
    });

    test("over the API: 202 with the build, 409 when the repo is dirty, builds on the project", async () => {
        const repo = await makeRepo();
        const { deps, proposal, project } = setup(async () => done(), repo);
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

    test("the prompt names the branch and the rules", () => {
        const p = buildPrompt(
            { id: 1, name: "Shop", codeFolders: [], docFolders: [], people: [], createdAt: "" },
            { id: 2, projectId: 1, dreamRunId: 1, title: "T", what: "W", why: "Y", kind: "fix", size: "XS", urgent: false, status: "go", deferrals: 0, decidedAt: null, decidedBy: null, createdAt: "" },
            "timothy/2-t",
            "main",
        );
        expect(p).toContain("`timothy/2-t`");
        expect(p).toContain("never");
        expect(p.toLowerCase()).toContain("push");
    });
});
