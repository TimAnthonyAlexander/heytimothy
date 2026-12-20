// The implementor: Ye builds one Go'd proposal and does its own git work. The harness only
// looks: before, that every repo is clean; after, which branches Ye made and whether it left
// anything the way it shouldn't.
import { currentBranch, git, gitOk, isClean, lastActivity, remoteRefs, repoRoot, slug } from "./git.ts";
import type { SettingsService } from "./settings.ts";
import type { Build, BuiltBranch, Project, Proposal, Store } from "./store.ts";
import type { YeOutcome, YeRunner } from "./ye.ts";

export class BuildError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "not_go" | "no_repo" | "busy" | "dirty" | "detached" | "recently_used",
    ) {
        super(message);
    }
}

export function buildPrompt(project: Project, proposal: Proposal, branch: string): string {
    const folders = (label: string, list: readonly string[]) => (list.length ? [`${label}:`, ...list.map((f) => `- ${f}`)] : []);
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
        ...folders("Code (each is, or is inside, a git repository)", project.codeFolders),
        ...folders("Documents (read only)", project.docFolders),
        "",
        "## Rules",
        `- In every repository you change, make a branch \`${branch}\` from the branch it's on, and commit your work there in clear commits.`,
        "- When you're done, switch every repository back to the branch it was on, with no uncommitted changes left.",
        "- Never commit to the owner's branches, merge, rebase them, or push.",
        "- Read each repository's notes (CLAUDE.md, YE.md, AGENTS.md, README) and follow its conventions.",
        "- Nothing real may happen: no emails, payments, deploys, messages or calls to production services.",
        "- Database changes must be easy to reverse: additions only, never dropping or rewriting data. Back up a local database before migrating it.",
        "- Run the typecheck and tests where they exist, and fix what you broke.",
        "- If the change turns out to be a bad idea or impossible, stop and say why instead of forcing it.",
        "",
        "End with a short summary for the owner: what you built, anything left undone, and how to try it.",
    ].join("\n");
}

interface RepoBefore {
    readonly repo: string;
    readonly branch: string;
    readonly head: string;
    readonly remotes: string;
    readonly timothyBranches: string;
}

const timothyBranches = (repo: string) => gitOk(repo, ["for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads/timothy/"]);

export class BuildService {
    private current: Promise<void> | null = null;

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly runYe: YeRunner,
    ) {}

    /** Checks it may build and returns at once; Ye runs in the background */
    async start(proposalId: number, opts: { readonly manual: boolean }): Promise<Build> {
        const proposal = this.store.getProposal(proposalId);
        if (!proposal) throw new BuildError("No such proposal.", "not_found");
        if (proposal.status !== "go") throw new BuildError("Only proposals you said Go to are built.", "not_go");
        if (this.current) throw new BuildError("Timothy is already building something.", "busy");
        const project = this.store.getProject(proposal.projectId)!;
        const settings = this.config.effective(project.id);

        const roots = await Promise.all(project.codeFolders.map(repoRoot));
        const repos = [...new Set(roots.filter((r): r is string => r !== null))];
        if (repos.length === 0) throw new BuildError("None of the project's code folders is a git repository.", "no_repo");
        const before: RepoBefore[] = [];
        for (const repo of repos) {
            const branch = await currentBranch(repo);
            if (!branch) throw new BuildError(`${repo} isn't on a branch.`, "detached");
            if (!(await isClean(repo))) throw new BuildError(`${repo} has uncommitted changes. Commit or stash them first.`, "dirty");
            if (!opts.manual && Date.now() / 1000 - (await lastActivity(repo)) < settings.build.quietMinutes * 60) {
                throw new BuildError(`You worked in ${repo} recently.`, "recently_used");
            }
            before.push({ repo, branch, head: await gitOk(repo, ["rev-parse", "HEAD"]), remotes: await remoteRefs(repo), timothyBranches: await timothyBranches(repo) });
        }

        const branch = `timothy/${proposal.id}-${slug(proposal.title) || "build"}`;
        const { model, effort } = settings.models.implementor;
        const build = this.store.startBuild({ proposalId, projectId: project.id, branch, model });
        const started = performance.now();
        this.current = this.runYe({
            cwd: project.codeFolders[0]!,
            prompt: buildPrompt(project, proposal, branch),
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
                const { branches, problems } = await look(before).catch((e: Error) => ({ branches: [], problems: [`Couldn't look at the repositories: ${e.message}`] }));
                const commits = branches.reduce((n, b) => n + b.commits, 0);
                this.store.finishBuild(build.id, {
                    ok: out.ok && commits > 0,
                    error: out.error ?? (out.ok && commits === 0 ? "Ye made no commits." : undefined),
                    summary: out.result || undefined,
                    branches,
                    problems,
                    yeSession: out.sessionId,
                    turns: out.turns,
                    inputTokens: out.inputTokens,
                    outputTokens: out.outputTokens,
                });
            })
            .finally(() => {
                this.current = null;
            });
        return build;
    }

    /** For tests: wait until the running build is done */
    settled(): Promise<void> {
        return this.current ?? Promise.resolve();
    }
}

// What Ye left behind: its new branches, and anything that isn't the way it should be
async function look(before: readonly RepoBefore[]): Promise<{ branches: BuiltBranch[]; problems: string[] }> {
    const branches: BuiltBranch[] = [];
    const problems: string[] = [];
    for (const b of before) {
        const known = new Set(b.timothyBranches.split("\n"));
        for (const line of (await timothyBranches(b.repo)).split("\n").filter(Boolean)) {
            if (known.has(line)) continue;
            const name = line.split(" ")[0]!;
            const commits = Number(await gitOk(b.repo, ["rev-list", "--count", `${b.head}..${name}`]));
            if (commits > 0) branches.push({ repo: b.repo, branch: name, base: b.branch, commits });
        }
        const on = await currentBranch(b.repo);
        if (on !== b.branch) problems.push(`${b.repo} is on ${on ?? "no branch"}, not ${b.branch}.`);
        if (!(await isClean(b.repo))) problems.push(`${b.repo} has uncommitted changes.`);
        if ((await git(b.repo, ["rev-parse", `refs/heads/${b.branch}`])).out !== b.head) problems.push(`${b.branch} in ${b.repo} has new commits.`);
        if ((await remoteRefs(b.repo)) !== b.remotes) problems.push(`A remote branch of ${b.repo} changed. Something may have been pushed.`);
    }
    return { branches, problems };
}
