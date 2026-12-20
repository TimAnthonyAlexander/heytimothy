// The implementor: Ye builds one Go'd proposal on its own branch of the project's repo.
// The harness guarantees only what must never fail: the user's work is untouched, they end
// up back on their branch, their branch doesn't move, nothing is pushed. Everything else is
// instructions to Ye.
import { currentBranch, git, gitOk, isClean, lastActivity, remoteRefs, repoRoot, slug } from "./git.ts";
import type { SettingsService } from "./settings.ts";
import type { Build, Project, Proposal, Store } from "./store.ts";
import type { YeOutcome, YeRunner } from "./ye.ts";

export class BuildError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "not_go" | "no_repo" | "busy" | "dirty" | "detached" | "recently_used",
    ) {
        super(message);
    }
}

export function buildPrompt(project: Project, proposal: Proposal, branch: string, baseBranch: string): string {
    return [
        `You are building one change in the project "${project.name}". The owner approved it; build it well and completely.`,
        "",
        `## ${proposal.title}`,
        `Kind: ${proposal.kind}. Size: ${proposal.size}.`,
        "",
        "What:",
        proposal.what,
        "",
        "Why:",
        proposal.why,
        "",
        "## Rules",
        `- You are on the branch \`${branch}\`, made from \`${baseBranch}\`. Commit your work there in clear commits. Never switch branches, merge, rebase onto another branch, or push.`,
        "- Read the project's notes (CLAUDE.md, YE.md, AGENTS.md, README) and follow its conventions.",
        "- Nothing real may happen: no emails, payments, deploys, messages or calls to production services.",
        "- Database changes must be easy to reverse: additions only, never dropping or rewriting data. Back up a local database before migrating it.",
        "- Run the project's typecheck and tests if it has them, and fix what you broke.",
        "- If the change turns out to be a bad idea or impossible, stop and say why instead of forcing it.",
        "",
        "When you are done, end with a short summary for the owner: what you built, anything left undone, and how to try it.",
    ].join("\n");
}

interface Running {
    readonly build: Build;
    readonly remotesBefore: string;
    readonly work: Promise<void>;
}

export class BuildService {
    private current: Running | null = null;

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly runYe: YeRunner,
    ) {}

    /** Checks it may build, makes the branch, and returns at once; Ye runs in the background */
    async start(proposalId: number, opts: { readonly manual: boolean }): Promise<Build> {
        const proposal = this.store.getProposal(proposalId);
        if (!proposal) throw new BuildError("No such proposal.", "not_found");
        if (proposal.status !== "go") throw new BuildError("Only proposals you said Go to are built.", "not_go");
        if (this.current) throw new BuildError("Timothy is already building something.", "busy");
        const project = this.store.getProject(proposal.projectId)!;
        const settings = this.config.effective(project.id);

        const folder = project.codeFolders[0];
        const repo = folder ? await repoRoot(folder) : null;
        if (!folder || !repo) throw new BuildError("The project's first code folder isn't a git repository.", "no_repo");
        const baseBranch = await currentBranch(repo);
        if (!baseBranch) throw new BuildError("The repository isn't on a branch.", "detached");
        if (!(await isClean(repo))) throw new BuildError("The repository has uncommitted changes. Commit or stash them first.", "dirty");
        if (!opts.manual) {
            const quietFor = Date.now() / 1000 - (await lastActivity(repo));
            if (quietFor < settings.build.quietMinutes * 60) throw new BuildError("You worked in this repository recently.", "recently_used");
        }

        const baseSha = await gitOk(repo, ["rev-parse", "HEAD"]);
        const branch = await this.freeBranchName(repo, `timothy/${proposal.id}-${slug(proposal.title) || "build"}`);
        const remotesBefore = await remoteRefs(repo);
        await gitOk(repo, ["switch", "-c", branch]);

        const { model, effort } = settings.models.implementor;
        const build = this.store.startBuild({ proposalId, projectId: project.id, repo, baseBranch, baseSha, branch, model });
        const started = performance.now();
        const work = this.runYe({
            cwd: folder,
            prompt: buildPrompt(project, proposal, branch, baseBranch),
            model,
            effort,
            darioBaseUrl: settings.dario.baseUrl,
            timeoutMs: settings.build.maxMinutes * 60_000,
        })
            .catch((e: Error): YeOutcome => ({ ok: false, result: "", error: e.message, turns: 0, inputTokens: 0, outputTokens: 0 }))
            .then(async (out) => {
                this.store.recordLlmCall({
                    purpose: "build",
                    model,
                    inputTokens: out.inputTokens,
                    outputTokens: out.outputTokens,
                    cacheReadTokens: 0,
                    cacheWriteTokens: 0,
                    durationMs: Math.round(performance.now() - started),
                    ok: out.ok,
                });
                const end = await this.settle(build, remotesBefore).catch((e: Error) => ({ commits: 0, problems: [`Putting the repository back failed: ${e.message}`] }));
                this.store.finishBuild(build.id, {
                    ok: out.ok && end.commits > 0,
                    error: out.error ?? (out.ok && end.commits === 0 ? "Ye made no commits." : undefined),
                    summary: out.result || undefined,
                    commits: end.commits,
                    problems: end.problems,
                    yeSession: out.sessionId,
                    turns: out.turns,
                    inputTokens: out.inputTokens,
                    outputTokens: out.outputTokens,
                });
            })
            .finally(() => {
                this.current = null;
            });
        this.current = { build, remotesBefore, work };
        return build;
    }

    /** A build left running by an engine that stopped: put its repository back and close it */
    async recoverInterrupted(): Promise<void> {
        for (const build of this.store.runningBuilds()) {
            const end = await this.settle(build, null).catch((e: Error) => ({ commits: 0, problems: [`Putting the repository back failed: ${e.message}`] }));
            this.store.finishBuild(build.id, { ok: false, error: "The engine stopped during this build.", commits: end.commits, problems: end.problems, turns: 0, inputTokens: 0, outputTokens: 0 });
        }
    }

    /** For tests: wait until the running build is done */
    settled(): Promise<void> {
        return this.current?.work ?? Promise.resolve();
    }

    private async freeBranchName(repo: string, wanted: string): Promise<string> {
        for (let n = 1; ; n++) {
            const name = n === 1 ? wanted : `${wanted}-${n}`;
            if ((await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])).code !== 0) return name;
        }
    }

    // The end state the harness guarantees, whatever Ye did
    private async settle(build: Build, remotesBefore: string | null): Promise<{ commits: number; problems: string[] }> {
        const { repo, branch, baseBranch, baseSha } = build;
        const problems: string[] = [];

        if (!(await isClean(repo))) {
            const on = await currentBranch(repo);
            const committed =
                on === branch &&
                (await git(repo, ["add", "-A"])).code === 0 &&
                (await git(repo, ["commit", "-m", "Work Timothy's build left uncommitted"])).code === 0;
            if (committed) problems.push("Ye left changes uncommitted. They're committed on the branch.");
            else {
                await gitOk(repo, ["stash", "push", "--include-untracked", "-m", `timothy build ${build.id}: left over`]);
                problems.push(`Ye left changes it couldn't commit. They're in a stash named "timothy build ${build.id}: left over".`);
            }
        }

        const baseNow = await gitOk(repo, ["rev-parse", `refs/heads/${baseBranch}`]);
        if (baseNow !== baseSha) {
            if ((await currentBranch(repo)) === baseBranch) await gitOk(repo, ["switch", "--detach"]);
            const kept = `${branch}-on-${slug(baseBranch) || "base"}`;
            await gitOk(repo, ["branch", "-f", kept, baseNow]);
            await gitOk(repo, ["update-ref", `refs/heads/${baseBranch}`, baseSha, baseNow]);
            problems.push(`Ye committed to ${baseBranch}. Those commits are on ${kept} now, and ${baseBranch} is back where it was.`);
        }

        if ((await currentBranch(repo)) !== baseBranch) await gitOk(repo, ["switch", baseBranch]);

        if (remotesBefore !== null && (await remoteRefs(repo)) !== remotesBefore) problems.push("A remote branch changed during the build. Something may have been pushed.");

        const exists = (await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).code === 0;
        const commits = exists ? Number(await gitOk(repo, ["rev-list", "--count", `${baseSha}..${branch}`])) : 0;
        if (exists && commits === 0) await gitOk(repo, ["branch", "-D", branch]);
        return { commits, problems };
    }
}
