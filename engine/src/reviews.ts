// Reviews: a change Timothy built waits for your answer before the project's next build starts.
// Approve: a short Ye run merges its branch into the branch it was built from, in every repo,
// and the harness checks the result. Decline: it's dropped; the branch stays unless you ask for
// it to go, and then a chores run deletes it here (never on a remote). Change: your comment, and
// the next build there continues the same branch. After the hours you set, a change without
// problems is approved by itself. The harness only reads git; Ye makes every change.
import { captionShots, listShots, withoutShotLines, type Shot } from "./browse.ts";
import { summaryProblems } from "./builds.ts";
import { currentBranch, git, isClean, lastActivity } from "./git.ts";
import type { SettingsService } from "./settings.ts";
import type { Build, BuiltBranch, Review, ReviewState, Store } from "./store.ts";
import { maskSecrets } from "./trail.ts";
import { tryIt } from "./weeks.ts";
import type { WorkService } from "./work.ts";
import type { YeOutcome, YeRunner } from "./ye.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MERGE_MS = 30 * MINUTE;
const CHORE_MS = 10 * MINUTE;
// Your signs of work in a project count only from a little after he finished there
const SETTLE_MS = 10 * MINUTE;
const ANSWERED_SHOWN = 20;
const REPORT_MAX = 4000;

export class ReviewError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "decided" | "busy" | "blocked" | "invalid",
    ) {
        super(message);
    }
}

/** A review as the Reviews page shows it */
export interface ReviewView {
    readonly id: number;
    readonly buildId: number;
    readonly proposalId: number;
    readonly projectId: number;
    readonly project: string;
    readonly title: string;
    readonly state: ReviewState;
    readonly createdAt: string;
    readonly decidedAt: string | null;
    readonly decidedBy: Review["decidedBy"];
    readonly comment: string | null;
    readonly note: string | null;
    readonly report: string | null;
    readonly pushed: boolean;
    readonly branchState: Review["branchState"];
    readonly branch: string;
    readonly branches: readonly { readonly repo: string; readonly branch: string; readonly base: string; readonly commits: number }[];
    readonly commits: number;
    // Ye's "How to try it" steps, and the rest of its summary
    readonly tryIt: string | null;
    readonly summary: string;
    // Screenshots of the change (GET /shots/build-<buildId>/<file>), with what each shows
    readonly shots: readonly Shot[];
    // What the harness found wrong, and what Ye said is wrong (PROBLEM: lines)
    readonly problems: readonly string[];
    // When it's approved by itself unless you answer; null: not set, or it can't be
    readonly autoApproveAt: string | null;
    // Why it won't be approved by itself although the setting is on
    readonly autoHeld: string | null;
    // Whether approving it by hand pushes too
    readonly pushOnApprove: boolean;
}

/** One branch to merge, where its repo is now, and where to push (null: don't) */
export interface MergeItem {
    readonly repo: string;
    readonly branch: string;
    readonly base: string;
    readonly on: string;
    readonly remote: string | null;
}

export function mergePrompt(title: string, items: readonly MergeItem[], opts: { readonly auto: boolean; readonly push: boolean }): string {
    const repos = [...new Map(items.map((i) => [i.repo, i])).values()];
    return [
        `The owner approved a change built on its own branch: "${title}". Merge it now, and do nothing else.`,
        "",
        ...items.map((i) => `- In ${i.repo}: merge \`${i.branch}\` into \`${i.base}\`.`),
        "",
        "Each repository is on this branch now, and must be on it again when you're done, with no uncommitted changes:",
        ...repos.map((i) => `- ${i.repo}: ${i.on}`),
        "",
        "For each merge:",
        ...(opts.auto
            ? [
                  "0. Nobody looked at this change: it was approved after waiting. First switch to the change's branch and run the typecheck and tests there (as the repository's notes say). If they fail, don't merge anything: switch back and end with a line starting with TESTS FAILED: that says what failed.",
              ]
            : []),
        "1. Switch to the branch it goes into and run `git merge --no-ff <branch>`.",
        "2. If it conflicts and the conflicts are small and clear, resolve them so both sides keep working, and finish the merge. If they're large or you're unsure, run exactly `git merge --abort` and end with a line starting with CONFLICT: that names the files.",
        "3. Run the typecheck and tests where they exist. Say whether they pass. Don't change code to make them pass, unless a failure comes from how you resolved a conflict.",
        "4. Switch back to the branch the repository was on.",
        ...(opts.push
            ? ["5. Push the branch it went into, with exactly the command below, as a command of its own. Push nothing else:", ...repos.filter((i) => i.remote).map((i) => `   - In ${i.repo}: \`git push ${i.remote} ${i.base}\``)]
            : ["Don't push anything."]),
        "",
        "Never rebase, force anything, delete a branch, or touch any other branch.",
        "End with a short report for the owner: merged or not, any conflicts you resolved and how, and the test results.",
    ].join("\n");
}

export function deletePrompt(items: readonly { readonly repo: string; readonly branch: string }[]): string {
    return [
        "The owner declined a change and asked for its branch to be deleted. Delete exactly these local branches, each with exactly the command shown, as a command of its own, and do nothing else:",
        ...items.map((i) => `- In ${i.repo}: \`git branch -D ${i.branch}\``),
        "",
        "Don't switch branches, don't touch remote branches or any other branch, and don't push.",
    ].join("\n");
}

const has = async (repo: string, ref: string) => (await git(repo, ["rev-parse", "--verify", "--quiet", ref], 10_000).catch(() => ({ code: 128 }))).code === 0;
const branchExists = (repo: string, branch: string) => has(repo, `refs/heads/${branch}`);
const isAncestor = async (repo: string, a: string, b: string) =>
    (await git(repo, ["merge-base", "--is-ancestor", `refs/heads/${a}`, `refs/heads/${b}`], 10_000).catch(() => ({ code: 128 }))).code === 0;

/** The remote a branch pushes to ("origin"), or null without one */
async function remoteOf(repo: string, branch: string): Promise<string | null> {
    const r = await git(repo, ["for-each-ref", "--format=%(upstream:remotename)", `refs/heads/${branch}`], 10_000).catch(() => ({ code: 1, out: "" }));
    return r.code === 0 && r.out.trim() ? r.out.trim() : null;
}

/** Whether the branch is where its remote has it */
async function isPushed(repo: string, branch: string): Promise<boolean> {
    const local = await git(repo, ["rev-parse", `refs/heads/${branch}`], 10_000);
    const remote = await git(repo, ["rev-parse", `${branch}@{upstream}`], 10_000);
    return local.code === 0 && remote.code === 0 && local.out === remote.out;
}

/** The remotes that have a branch of this name */
async function remotesWith(repo: string, branch: string): Promise<string[]> {
    const r = await git(repo, ["for-each-ref", "--format=%(refname)", "refs/remotes/"], 10_000).catch(() => ({ code: 1, out: "" }));
    if (r.code !== 0) return [];
    return r.out
        .split("\n")
        .filter((ref) => ref.endsWith(`/${branch}`))
        .map((ref) => ref.slice("refs/remotes/".length, -(branch.length + 1)))
        .filter((remote) => remote && !remote.includes("/"));
}

/** Whether git can merge it without a conflict; null when this git can't tell (before 2.38) */
async function mergesCleanly(repo: string, base: string, branch: string): Promise<boolean | null> {
    const r = await git(repo, ["merge-tree", "--write-tree", `refs/heads/${base}`, `refs/heads/${branch}`], 30_000).catch(() => ({ code: 128 }));
    return r.code === 0 ? true : r.code === 1 ? false : null;
}

const failed = (e: Error): YeOutcome => ({ ok: false, result: "", error: e.message, turns: 0, inputTokens: 0, outputTokens: 0 });
const names = (list: readonly string[]) => (list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

export class ReviewService {
    private readonly jobs = new Map<number, Promise<void>>();
    private ticking: Promise<void> | null = null;
    /** Timothy's home, where a change's screenshots are kept */
    home: string | null = null;

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly runYe: YeRunner,
        private readonly work: WorkService | null = null,
    ) {}

    /** What's wrong with the change: the harness's findings after the build, and Ye's own PROBLEM: lines */
    problems(build: Build): string[] {
        return [...build.problems, ...summaryProblems(build.summary)];
    }

    view(r: Review): ReviewView {
        const build = this.store.getBuild(r.buildId)!;
        const { steps, rest } = tryIt(build.summary);
        const problems = this.problems(build);
        const settings = this.config.effective(r.projectId).review;
        const blocked = problems.length > 0 || r.note !== null;
        const open = r.state === "waiting";
        return {
            id: r.id,
            buildId: r.buildId,
            proposalId: r.proposalId,
            projectId: r.projectId,
            project: this.store.getProject(r.projectId)?.name ?? "",
            title: this.store.getProposal(r.proposalId)?.title ?? "",
            state: r.state,
            createdAt: r.createdAt,
            decidedAt: r.decidedAt,
            decidedBy: r.decidedBy,
            comment: r.comment,
            note: r.note,
            report: r.report,
            pushed: r.pushed,
            branchState: r.branchState,
            branch: build.branches[0]?.branch ?? build.branch,
            branches: build.branches.map((b) => ({ repo: b.repo, branch: b.branch, base: b.base, commits: b.commits })),
            commits: build.branches.reduce((n, b) => n + b.commits, 0),
            tryIt: steps && (withoutShotLines(steps, `build-${build.id}`) || null),
            summary: withoutShotLines(rest.split("\n").filter((l) => summaryProblems(l).length === 0).join("\n"), `build-${build.id}`),
            shots: this.home ? captionShots(listShots(this.home, `build-${build.id}`), build.summary) : [],
            problems,
            autoApproveAt: open && settings.autoApproveHours > 0 && !blocked ? new Date(Date.parse(r.createdAt) + settings.autoApproveHours * HOUR).toISOString() : null,
            autoHeld:
                open && settings.autoApproveHours > 0 && blocked
                    ? problems.length
                        ? "It has problems, so it waits for you."
                        : "It didn't go through last time, so it waits for you."
                    : null,
            pushOnApprove: settings.pushOnApprove,
        };
    }

    /** Waiting ones oldest first, and the ones answered lately, newest first */
    list(): { readonly waiting: ReviewView[]; readonly answered: ReviewView[] } {
        return {
            waiting: this.store.reviews(["waiting", "merging"]).map((r) => this.view(r)),
            answered: this.store.reviewsDecided(ANSWERED_SHOWN).map((r) => this.view(r)),
        };
    }

    private waiting(id: number): Review {
        const r = this.store.getReview(id);
        if (!r) throw new ReviewError("No such change to review.", "not_found");
        if (r.state === "merging" || this.jobs.has(id)) throw new ReviewError("It's being merged right now.", "busy");
        if (r.state !== "waiting") throw new ReviewError("You answered that one already.", "decided");
        return r;
    }

    /**
     * Approve: Ye merges the branch into the branch it was built from in every repo (the chores
     * model when git says it merges cleanly, else the builder's), runs the tests, and pushes only
     * when the project's setting says so. Returns once it's started; the harness checks the end.
     */
    async approve(id: number, by: "you" | "auto" = "you"): Promise<void> {
        const r = this.waiting(id);
        const build = this.store.getBuild(r.buildId)!;
        const project = this.store.getProject(r.projectId)!;
        if (this.store.runningBuild()?.projectId === r.projectId) throw new ReviewError(`Timothy is building in ${project.name} right now.`, "busy");
        const settings = this.config.effective(r.projectId);
        const push = by === "you" ? settings.review.pushOnApprove : settings.review.pushAuto;

        const on = new Map<string, string>();
        for (const repo of [...new Set(build.branches.map((b) => b.repo))]) {
            const branch = await currentBranch(repo);
            if (!branch) throw new ReviewError(`${repo} isn't on a branch.`, "blocked");
            if (!(await isClean(repo).catch(() => false))) throw new ReviewError(`${repo} has uncommitted changes. Commit or stash them first.`, "blocked");
            on.set(repo, branch);
        }
        const todo: BuiltBranch[] = [];
        for (const b of build.branches) {
            if (b.branch === b.base) continue;
            if (!(await branchExists(b.repo, b.branch))) throw new ReviewError(`${b.branch} isn't in ${b.repo} anymore.`, "blocked");
            if (!(await isAncestor(b.repo, b.branch, b.base))) todo.push(b);
        }
        const bases = names([...new Set(build.branches.map((b) => b.base))]);
        if (todo.length === 0) {
            this.store.updateReview(id, { state: "approved", decidedAt: new Date().toISOString(), decidedBy: by, note: `It's in ${bases} already.` });
            await this.work?.recheck();
            return;
        }

        const items: MergeItem[] = await Promise.all(
            todo.map(async (b) => ({ repo: b.repo, branch: b.branch, base: b.base, on: on.get(b.repo)!, remote: push ? await remoteOf(b.repo, b.base) : null })),
        );
        const clean = (await Promise.all(todo.map((b) => mergesCleanly(b.repo, b.base, b.branch)))).every((c) => c === true);
        const { model, effort } = clean ? settings.models.chores : settings.models.implementor;
        const allow = ["git merge --abort", ...(push ? items.filter((i) => i.remote).map((i) => `git push ${i.remote} ${i.base}`) : [])];
        const title = this.store.getProposal(r.proposalId)?.title ?? "";
        this.store.updateReview(id, { state: "merging", note: null });
        const started = performance.now();

        const job = this.runYe({
            cwd: todo[0]!.repo,
            prompt: mergePrompt(title, items, { auto: by === "auto", push }),
            model,
            effort,
            darioBaseUrl: settings.dario.baseUrl,
            timeoutMs: MERGE_MS,
            allow: [...new Set(allow)],
        })
            .catch(failed)
            .then(async (out) => {
                this.store.recordLlmCall({
                    purpose: "review",
                    model,
                    inputTokens: out.inputTokens - (out.cacheReadTokens ?? 0),
                    outputTokens: out.outputTokens,
                    cacheReadTokens: out.cacheReadTokens ?? 0,
                    cacheWriteTokens: 0,
                    durationMs: Math.round(performance.now() - started),
                    ok: out.ok,
                    projectId: r.projectId,
                    auto: by === "auto",
                });
                const merged = await Promise.all(todo.map((b) => isAncestor(b.repo, b.branch, b.base)));
                const problems: string[] = [];
                for (const [repo, branch] of on) {
                    const now = await currentBranch(repo);
                    if (now !== branch) problems.push(`${repo} is on ${now ?? "no branch"}, not ${branch}.`);
                    if (!(await isClean(repo).catch(() => false))) problems.push(`${repo} has uncommitted changes.`);
                }
                let pushed = false;
                if (push && merged.every(Boolean)) {
                    const targets = [...new Map(items.map((i) => [`${i.repo}\0${i.base}`, i])).values()];
                    const states = await Promise.all(targets.map((i) => (i.remote ? isPushed(i.repo, i.base) : Promise.resolve(false))));
                    pushed = states.every(Boolean);
                    targets.forEach((i, n) => {
                        if (!i.remote) problems.push(`${i.base} in ${i.repo} has no remote, so it isn't pushed.`);
                        else if (!states[n]) problems.push(`${i.base} in ${i.repo} isn't pushed.`);
                    });
                }
                const said = out.result.match(/(?:TESTS FAILED|CONFLICT):.*/)?.[0]?.trim();
                const report = out.result ? clip(maskSecrets(out.result), REPORT_MAX) : null;
                if (merged.every(Boolean)) {
                    this.store.updateReview(id, {
                        state: "approved",
                        decidedAt: new Date().toISOString(),
                        decidedBy: by,
                        pushed,
                        report,
                        note: problems.length ? maskSecrets(problems.join(" ")) : null,
                    });
                } else {
                    const why = said ?? (out.error ? `Ye stopped: ${out.error}` : "Ye didn't merge it.");
                    this.store.updateReview(id, { state: "waiting", report, note: maskSecrets([`It isn't merged. ${why}`, ...problems].join(" ")) });
                }
                this.jobs.delete(id);
                // Approved: the project's next build may start
                await this.work?.recheck();
            })
            .catch((e: Error) => {
                if (this.store.getReview(id)?.state === "merging") this.store.updateReview(id, { state: "waiting", note: `It isn't merged: ${e.message}` });
            })
            .finally(() => this.jobs.delete(id));
        this.jobs.set(id, job);
    }

    /** Decline: dropped. The branch stays unless `deleteBranch`: then a chores run deletes it here, never on a remote */
    async decline(id: number, deleteBranch: boolean): Promise<void> {
        const r = this.waiting(id);
        this.store.updateReview(id, { state: "declined", decidedAt: new Date().toISOString(), decidedBy: "you", note: null, branchState: deleteBranch ? "deleting" : null });
        if (deleteBranch) this.deleteBranches(r);
        await this.work?.recheck();
    }

    private deleteBranches(r: Review): void {
        const build = this.store.getBuild(r.buildId)!;
        // Only branches one of his builds of this idea made, never one that was there before
        const his = new Set(
            this.store
                .builds(r.projectId, 200)
                .filter((b) => b.proposalId === r.proposalId)
                .flatMap((b) => b.branches.filter((x) => !x.existed).map((x) => `${x.repo}\0${x.branch}`)),
        );
        const settings = this.config.effective(r.projectId);
        const { model, effort } = settings.models.chores;
        const job = (async () => {
            const notes: string[] = [];
            const items: { repo: string; branch: string }[] = [];
            for (const b of build.branches) {
                if (b.branch === b.base || !his.has(`${b.repo}\0${b.branch}`)) {
                    notes.push(`${b.branch} in ${b.repo} was there before, so I left it.`);
                    continue;
                }
                if (!(await branchExists(b.repo, b.branch))) continue;
                if ((await currentBranch(b.repo)) === b.branch) {
                    notes.push(`${b.repo} is on ${b.branch}, so I left it.`);
                    continue;
                }
                const remotes = await remotesWith(b.repo, b.branch);
                if (remotes.length) notes.push(`It's still on ${names(remotes)}; I only deleted it on this computer.`);
                items.push({ repo: b.repo, branch: b.branch });
            }
            let gone = true;
            if (items.length) {
                const started = performance.now();
                const out = await this.runYe({
                    cwd: items[0]!.repo,
                    prompt: deletePrompt(items),
                    model,
                    effort,
                    darioBaseUrl: settings.dario.baseUrl,
                    timeoutMs: CHORE_MS,
                    allow: items.map((i) => `git branch -D ${i.branch}`),
                }).catch(failed);
                this.store.recordLlmCall({
                    purpose: "chore",
                    model,
                    inputTokens: out.inputTokens,
                    outputTokens: out.outputTokens,
                    cacheReadTokens: 0,
                    cacheWriteTokens: 0,
                    durationMs: Math.round(performance.now() - started),
                    ok: out.ok,
                    projectId: r.projectId,
                });
                const left = (await Promise.all(items.map(async (i) => ((await branchExists(i.repo, i.branch)) ? i : null)))).filter((i) => i !== null);
                gone = left.length === 0;
                if (!gone) notes.push(`${names(left.map((i) => i.branch))} ${left.length === 1 ? "is" : "are"} still there${out.error ? `: ${out.error}` : "."}`);
            }
            this.store.updateReview(r.id, { branchState: gone && items.length ? "deleted" : gone ? null : "failed", note: notes.length ? maskSecrets(notes.join(" ")) : null });
        })()
            .catch((e: Error) => void this.store.updateReview(r.id, { branchState: "failed", note: e.message }))
            .finally(() => this.jobs.delete(r.id));
        this.jobs.set(r.id, job);
    }

    /** Change: your comment; the project's next build continues the same branch with it */
    async change(id: number, comment: string): Promise<void> {
        const text = comment.trim();
        if (!text) throw new ReviewError("Say what should change.", "invalid");
        if (text.length > 4000) throw new ReviewError("That's too long; keep it under 4,000 characters.", "invalid");
        this.waiting(id);
        this.store.updateReview(id, { state: "changed", decidedAt: new Date().toISOString(), decidedBy: "you", comment: text, note: null });
        await this.work?.recheck();
    }

    /** Undo for Talk: a decline that kept the branch, or a change whose rework hasn't started, waits again */
    reopen(id: number): void {
        const r = this.store.getReview(id);
        if (!r) throw new ReviewError("No such change to review.", "not_found");
        const latest = this.store.latestBuild(r.proposalId);
        const fine = (r.state === "declined" && r.branchState === null) || (r.state === "changed" && latest?.id === r.buildId);
        if (!fine) throw new ReviewError("That can't be taken back anymore.", "decided");
        this.store.updateReview(id, { state: "waiting", decidedAt: null, decidedBy: null, comment: r.state === "changed" ? null : r.comment });
    }

    /** Every minute: changes you merged or deleted yourself are answered, and those waiting past their hours are approved */
    tick(at = new Date()): Promise<void> {
        this.ticking ??= this.step(at)
            .catch((e: Error) => console.error(`Reviews failed: ${e.message}`))
            .finally(() => {
                this.ticking = null;
            });
        return this.ticking;
    }

    private async step(at: Date): Promise<void> {
        let changed = false;
        for (const r of this.store.reviews(["waiting"])) {
            if (this.jobs.has(r.id)) continue;
            const build = this.store.getBuild(r.buildId)!;
            const states = await Promise.all(
                build.branches.map(async (b) => (b.branch === b.base ? "in" : !(await branchExists(b.repo, b.branch)) ? "gone" : (await isAncestor(b.repo, b.branch, b.base)) ? "in" : "out")),
            );
            if (states.length === 0) continue;
            const bases = names([...new Set(build.branches.map((b) => b.base))]);
            if (states.every((s) => s === "in")) {
                this.store.updateReview(r.id, { state: "approved", decidedAt: at.toISOString(), decidedBy: "outside", note: `It's in ${bases} already.` });
                changed = true;
            } else if (states.every((s) => s === "gone")) {
                this.store.updateReview(r.id, { state: "declined", decidedAt: at.toISOString(), decidedBy: "outside", note: "Its branch is gone." });
                changed = true;
            }
        }
        if (changed) await this.work?.recheck();
        await this.autoApprove(at);
    }

    /** One change a minute at most, through the same Approve; never with problems, while paused or during the freeze, or where you're working */
    private async autoApprove(at: Date): Promise<void> {
        if (this.work?.paused(at) || this.store.openFreeze()) return;
        for (const r of this.store.reviews(["waiting"])) {
            const settings = this.config.effective(r.projectId);
            const hours = settings.review.autoApproveHours;
            if (hours <= 0 || at.getTime() - Date.parse(r.createdAt) < hours * HOUR) continue;
            const build = this.store.getBuild(r.buildId)!;
            if (r.note !== null || this.problems(build).length > 0) continue;
            if (this.store.getProject(r.projectId)?.off || this.store.runningBuild()?.projectId === r.projectId) continue;
            // Your commits or branch switches since he finished there: you're in it
            const repos = [...new Set(build.branches.map((b) => b.repo))];
            const last = Math.max(0, ...(await Promise.all(repos.map((repo) => lastActivity(repo).catch(() => 0))))) * 1000;
            if (last > Date.parse(build.finishedAt ?? r.createdAt) + SETTLE_MS && at.getTime() - last < settings.auto.activeHours * HOUR) continue;
            try {
                await this.approve(r.id, "auto");
                return;
            } catch (e) {
                if (!(e instanceof ReviewError)) throw e;
            }
        }
    }

    /** For tests: wait until the review's merge or branch deletion is done */
    settled(id: number): Promise<void> {
        return this.jobs.get(id) ?? Promise.resolve();
    }
}
