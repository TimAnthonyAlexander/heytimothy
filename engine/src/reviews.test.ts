import { describe, expect, test } from "bun:test";
import { summaryProblems } from "./builds.ts";
import { deletePrompt, mergePrompt } from "./reviews.ts";
import { handle, type EngineDeps } from "./server.ts";
import type { NewProposal, Project, Proposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { makeRepo, sh } from "./testing/repo.ts";
import type { YeJob, YeOutcome, YeRunner } from "./ye.ts";

const idea = (title: string): NewProposal => ({ title, what: "W", why: "Y", kind: "feature", size: "S", urgent: false });

const SUMMARY = "Added funnel analytics.\n\n## How to try it\n1. Run `bun dev` and open localhost:8080/profile.\n2. Before: no chart. Now: a funnel chart.";

const git = async (repo: string, cmd: string) => (await sh(repo, cmd).text()).trim();

/**
 * A fake Ye that does what a good one would: builds on the branch the prompt names (continuing
 * it when it's there), merges as the merge prompt asks, deletes as the delete prompt asks
 */
function fakeYe(opts: { summary?: string; mergeFails?: boolean } = {}) {
    const jobs: YeJob[] = [];
    const ye: YeRunner = async (job): Promise<YeOutcome> => {
        jobs.push(job);
        const n = jobs.length;
        if (job.prompt.includes("Merge it now")) {
            if (opts.mergeFails) return { ok: true, result: "CONFLICT: src/app.ts clashes with main.", turns: 1, inputTokens: 10, outputTokens: 5 };
            const on = new Map([...job.prompt.matchAll(/^- (\/\S+): (\S+)$/gm)].map((m) => [m[1]!, m[2]!]));
            for (const m of job.prompt.matchAll(/^- In (\S+): merge `([^`]+)` into `([^`]+)`\.$/gm)) {
                const [, repo, branch, base] = m;
                await sh(repo!, `git switch -q ${base} && git merge -q --no-ff ${branch} -m 'Merge ${branch}'`);
                const push = job.prompt.match(new RegExp(`In ${repo}: \`(git push \\S+ ${base})\``))?.[1];
                if (push) await sh(repo!, push);
                await sh(repo!, `git switch -q ${on.get(repo!)}`);
            }
            return { ok: true, result: "Merged. TESTS: passed.", turns: 2, inputTokens: 10, outputTokens: 5 };
        }
        if (job.prompt.includes("Delete exactly these local branches")) {
            for (const m of job.prompt.matchAll(/^- In (\S+): `(git branch -D \S+)`$/gm)) await sh(m[1]!, m[2]!);
            return { ok: true, result: "Deleted.", turns: 1, inputTokens: 10, outputTokens: 5 };
        }
        const branch = job.prompt.match(/`(timothy\/[^`]+)`/)![1]!;
        const exists = (await sh(job.cwd, `git branch --list ${branch}`).text()).trim() !== "";
        await sh(job.cwd, `git switch -q ${exists ? "" : "-c "}${branch} && echo 'export const x${n} = ${n};' > f${n}.ts && git add -A && git commit -qm 'work ${n}' && git switch -q main`);
        return { ok: true, result: opts.summary ?? SUMMARY, sessionId: `s${n}`, turns: 3, inputTokens: 100, outputTokens: 20 };
    };
    return { ye, jobs };
}

function addProject(deps: EngineDeps, name: string, codeFolders: string[], ideas: NewProposal[]): { project: Project; proposals: Proposal[] } {
    const project = deps.store.createProject({ name, codeFolders, docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
    const proposals = deps.store.proposals(project.id).reverse();
    proposals.forEach((p) => deps.store.decide(p.id, "go", "you"));
    return { project, proposals };
}

const call = (deps: EngineDeps, path: string, body?: unknown) =>
    handle(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }), deps);

/** A project with two Go'd ideas, the first built: its review waits */
async function built(central: Record<string, unknown> = {}, opts: Parameters<typeof fakeYe>[0] = {}, sessionKnown?: (id: string) => boolean) {
    const { ye, jobs } = fakeYe(opts);
    const deps = testDeps(central, "t", ye, sessionKnown);
    const repo = await makeRepo();
    // Where pushes go
    await sh(repo, "git branch -q -u origin/main");
    const { project, proposals } = addProject(deps, "Lairner", [repo], [idea("Funnel analytics"), idea("Streaks")]);
    await deps.work.start("work");
    await deps.work.settled();
    const review = deps.store.reviews(["waiting"])[0]!;
    return { deps, jobs, repo, project, proposals, review };
}

describe("reviews", () => {
    test("a finished build becomes a review waiting for you, with how to try it up front", async () => {
        const { deps, jobs, review, proposals } = await built({}, { summary: `${SUMMARY}\n\nPROBLEM: the e2e tests still fail.` });
        expect(jobs).toHaveLength(1);
        expect(review).toMatchObject({ state: "waiting", proposalId: proposals[0]!.id, decidedBy: null });
        const { waiting, answered } = deps.reviews.list();
        expect(answered).toEqual([]);
        expect(waiting).toHaveLength(1);
        expect(waiting[0]).toMatchObject({ title: "Funnel analytics", project: "Lairner", branch: "timothy/1-funnel-analytics", commits: 1, problems: ["the e2e tests still fail."] });
        expect(waiting[0]!.tryIt).toContain("localhost:8080/profile");
        expect(waiting[0]!.summary).toBe("Added funnel analytics.");
        expect(summaryProblems("All good.\n**PROBLEM:** typecheck fails\nPROBLEM: none")).toEqual(["typecheck fails"]);
    });

    test("the project's next build waits until you've answered; other projects go on", async () => {
        const { deps, jobs, project, proposals } = await built();
        const now = await deps.work.now();
        expect(now.queue).toEqual([]);
        expect(now.reviews).toMatchObject([{ title: "Funnel analytics", project: "Lairner", state: "waiting", held: 1 }]);
        await expect(deps.builds.start(proposals[1]!.id, { manual: true })).rejects.toMatchObject({ code: "review" });
        expect(await deps.builds.check(proposals[1]!.id)).toBe("Funnel analytics waits for your review.");
        await expect(deps.work.start("work", project.id)).rejects.toMatchObject({ code: "nothing_to_do" });

        const cafe = addProject(deps, "Cafe", [await makeRepo()], [idea("Menu")]);
        await deps.work.start("work");
        await deps.work.settled();
        expect(jobs.map((j) => j.prompt.match(/^## (.+)$/m)?.[1])).toEqual(["Funnel analytics", "Menu"]);
        expect(deps.store.builds(cafe.project.id)[0]!.status).toBe("done");
    });

    test("approve: Ye merges it into the branch it was built from, the harness checks it, and the next build may start", async () => {
        const { deps, jobs, repo, review } = await built();
        const res = await call(deps, `/reviews/${review.id}/approve`, {});
        expect(res.status).toBe(200);
        expect(((await res.json()) as { waiting: { state: string }[] }).waiting[0]!.state).toBe("merging");
        await deps.reviews.settled(review.id);

        const merge = jobs[1]!;
        expect(merge.prompt).toContain("merge `timothy/1-funnel-analytics` into `main`");
        expect(merge.prompt).toContain("Don't push anything.");
        expect(merge.prompt).not.toContain("TESTS FAILED");
        // git says it merges cleanly: the chores model does it
        expect(merge.model).toBe("claude-haiku-5-5");
        expect(merge.allow).toEqual(["git merge --abort"]);
        expect(deps.store.getReview(review.id)).toMatchObject({ state: "approved", decidedBy: "you", pushed: false, note: null, report: "Merged. TESTS: passed." });
        expect(await git(repo, "git branch --show-current")).toBe("main");
        expect(await git(repo, "git log -1 --format=%s")).toBe("Merge timothy/1-funnel-analytics");
        // Not pushed: the remote's main is where it was
        expect(await git(repo, "git rev-parse main")).not.toBe(await git(repo, "git rev-parse origin/main"));

        // Streaks is next; the recheck let it into the queue
        expect((await deps.work.now()).queue.map((q) => q.proposal.title)).toEqual(["Streaks"]);
        expect(deps.reviews.list().answered[0]).toMatchObject({ title: "Funnel analytics", state: "approved" });
        await expect(deps.reviews.approve(review.id)).rejects.toMatchObject({ code: "decided" });
    });

    test("approve refuses over uncommitted changes; a merge that doesn't happen waits again, saying why", async () => {
        const { deps, repo, review } = await built({}, { mergeFails: true });
        await sh(repo, "echo mine > mine.ts");
        await expect(deps.reviews.approve(review.id)).rejects.toMatchObject({ code: "blocked" });
        await sh(repo, "rm mine.ts");
        await deps.reviews.approve(review.id);
        await deps.reviews.settled(review.id);
        expect(deps.store.getReview(review.id)).toMatchObject({ state: "waiting", note: "It isn't merged. CONFLICT: src/app.ts clashes with main." });
        // It still holds the project
        expect((await deps.work.now()).queue).toEqual([]);
    });

    test("push only as the project says: by hand per pushOnApprove", async () => {
        const { deps, jobs, repo, review, project } = await built();
        deps.config.setForProject(project.id, "review.pushOnApprove", true);
        await deps.reviews.approve(review.id);
        await deps.reviews.settled(review.id);
        expect(jobs[1]!.prompt).toContain("`git push origin main`");
        expect(jobs[1]!.allow).toEqual(["git merge --abort", "git push origin main"]);
        expect(deps.store.getReview(review.id)).toMatchObject({ state: "approved", pushed: true, note: null });
        expect(await git(repo, "git rev-parse main")).toBe(await git(repo, "git rev-parse origin/main"));
    });

    test("decline keeps the branch; with Delete the branch too, a chores run deletes it here only", async () => {
        const kept = await built();
        await call(kept.deps, `/reviews/${kept.review.id}/decline`, { deleteBranch: false });
        expect(kept.deps.store.getReview(kept.review.id)).toMatchObject({ state: "declined", decidedBy: "you", branchState: null });
        expect(kept.jobs).toHaveLength(1);
        expect(await git(kept.repo, "git branch --list timothy/1-funnel-analytics")).toContain("timothy/1-funnel-analytics");
        // Streaks goes on
        expect((await kept.deps.work.now()).queue.map((q) => q.proposal.title)).toEqual(["Streaks"]);

        const gone = await built();
        // It was pushed once: the copy there stays
        await sh(gone.repo, "git push -q origin timothy/1-funnel-analytics");
        await call(gone.deps, `/reviews/${gone.review.id}/decline`, { deleteBranch: true });
        await gone.deps.reviews.settled(gone.review.id);
        const del = gone.jobs[1]!;
        expect(del.prompt).toBe(deletePrompt([{ repo: gone.repo, branch: "timothy/1-funnel-analytics" }]));
        expect(del.allow).toEqual(["git branch -D timothy/1-funnel-analytics"]);
        expect(gone.deps.store.getReview(gone.review.id)).toMatchObject({ state: "declined", branchState: "deleted", note: "It's still on origin; I only deleted it on this computer." });
        expect(await git(gone.repo, "git branch --list timothy/1-funnel-analytics")).toBe("");
        expect(await git(gone.repo, "git branch -r")).toContain("origin/timothy/1-funnel-analytics");
    });

    test("change: the next build continues the same branch with your comment, in Ye's session when it's still there", async () => {
        const { deps, jobs, repo, review, proposals } = await built();
        const res = await call(deps, `/reviews/${review.id}/change`, { comment: "Show percentages, not counts." });
        expect(res.status).toBe(200);
        expect((await call(deps, `/reviews/${review.id}/change`, { comment: "Again" })).status).toBe(409);
        // Sent back: it's the project's next build, before Streaks
        expect((await deps.work.now()).queue.map((q) => q.proposal.title)).toEqual(["Funnel analytics"]);
        await deps.work.start("work");
        await until(() => jobs.length >= 2);
        await deps.work.settled();

        const rework = jobs[1]!;
        expect(rework.resume).toBe("s1");
        expect(rework.prompt).toContain("Continue on your branch `timothy/1-funnel-analytics`");
        expect(rework.prompt).toContain("> Show percentages, not counts.");
        const build = deps.store.latestBuild(proposals[0]!.id)!;
        expect(build).toMatchObject({ status: "done", branch: "timothy/1-funnel-analytics", reviewId: review.id, comment: "Show percentages, not counts." });
        expect(build.branches).toMatchObject([{ branch: "timothy/1-funnel-analytics", commits: 2, existed: true }]);
        expect(await git(repo, "git rev-list --count main..timothy/1-funnel-analytics")).toBe("2");
        // The old review is closed by the rework, which waits as a review of its own
        expect(deps.store.getReview(review.id)!.state).toBe("reworked");
        expect(deps.store.reviews(["waiting"])).toMatchObject([{ buildId: build.id }]);
    });

    test("change without Ye's session: a fresh build told about the branch and your comment", async () => {
        const { deps, jobs, review } = await built({}, {}, () => false);
        await deps.reviews.change(review.id, "Use the brand colours.");
        await deps.work.start("work");
        await deps.work.settled();
        expect(jobs[1]!.resume).toBeUndefined();
        expect(jobs[1]!.prompt).toContain("## Sent back");
        expect(jobs[1]!.prompt).toContain("> Use the brand colours.");
        expect(jobs[1]!.prompt).toContain("That run's session is gone");
    });

    test("auto-approve after the hours you set, as auto, never with problems; pushing per pushAuto", async () => {
        const back = (deps: EngineDeps, id: number, hours: number) =>
            deps.store.db.query("UPDATE review SET created_at = $at WHERE id = $id").run({ id, at: new Date(Date.now() - hours * 3_600_000).toISOString() });

        const off = await built();
        back(off.deps, off.review.id, 100);
        await off.deps.reviews.tick();
        expect(off.deps.store.getReview(off.review.id)!.state).toBe("waiting");

        const on = await built({ review: { autoApproveHours: 12 } });
        back(on.deps, on.review.id, 11);
        await on.deps.reviews.tick();
        expect(on.deps.store.getReview(on.review.id)!.state).toBe("waiting");
        expect(on.deps.reviews.list().waiting[0]!.autoApproveAt).not.toBeNull();
        back(on.deps, on.review.id, 13);
        await on.deps.reviews.tick();
        await on.deps.reviews.settled(on.review.id);
        const merge = on.jobs[1]!;
        expect(merge.prompt).toContain("TESTS FAILED");
        expect(merge.prompt).toContain("Don't push anything.");
        expect(on.deps.store.getReview(on.review.id)).toMatchObject({ state: "approved", decidedBy: "auto", pushed: false });

        const pushing = await built({ review: { autoApproveHours: 1, pushAuto: true } });
        back(pushing.deps, pushing.review.id, 2);
        await pushing.deps.reviews.tick();
        await pushing.deps.reviews.settled(pushing.review.id);
        expect(pushing.jobs[1]!.allow).toContain("git push origin main");
        expect(pushing.deps.store.getReview(pushing.review.id)).toMatchObject({ state: "approved", decidedBy: "auto", pushed: true });

        const broken = await built({ review: { autoApproveHours: 1 } }, { summary: `${SUMMARY}\nPROBLEM: the typecheck fails.` });
        back(broken.deps, broken.review.id, 5);
        await broken.deps.reviews.tick();
        expect(broken.deps.store.getReview(broken.review.id)!.state).toBe("waiting");
        expect(broken.jobs).toHaveLength(1);
        expect(broken.deps.reviews.list().waiting[0]).toMatchObject({ autoApproveAt: null, autoHeld: "It has problems, so it waits for you." });

        // Paused: nothing on his own, this included
        const paused = await built({ review: { autoApproveHours: 1 } });
        back(paused.deps, paused.review.id, 5);
        paused.deps.work.pause(null);
        await paused.deps.reviews.tick();
        expect(paused.deps.store.getReview(paused.review.id)!.state).toBe("waiting");
    });

    test("a change you merged yourself is answered as such", async () => {
        const { deps, jobs, repo, review } = await built();
        await sh(repo, "git merge -q --no-ff timothy/1-funnel-analytics -m mine");
        await deps.reviews.tick();
        expect(deps.store.getReview(review.id)).toMatchObject({ state: "approved", decidedBy: "outside", note: "It's in main already." });
        expect(jobs).toHaveLength(1);
    });

    test("the merge prompt only pushes what it names", () => {
        const items = [{ repo: "/r/api", branch: "timothy/1-x", base: "main", on: "dev", remote: "origin" }];
        expect(mergePrompt("X", items, { auto: false, push: false })).toContain("Don't push anything.");
        const pushing = mergePrompt("X", items, { auto: false, push: true });
        expect(pushing).toContain("`git push origin main`");
        expect(pushing).toContain("- /r/api: dev");
    });
});

const until = async (cond: () => boolean) => {
    for (let i = 0; i < 300 && !cond(); i++) await Bun.sleep(10);
    if (!cond()) throw new Error("timed out");
};
