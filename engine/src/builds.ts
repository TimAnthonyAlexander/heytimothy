// The implementor: Ye builds one Go'd proposal and does its own git work, told how by the
// owner's build instructions. The harness only looks: before, that every repo is clean;
// after, which branches Ye made or moved.
import { currentBranch, gitOk, isClean, lastActivity, repoRoot, slug } from "./git.ts";
import type { SettingsService } from "./settings.ts";
import type { Build, BuiltBranch, Project, Proposal, Store } from "./store.ts";
import { endTrail, pushStep, stepFor, trailKey } from "./trail.ts";
import type { YeOutcome, YeRunner } from "./ye.ts";

export class BuildError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "not_go" | "no_repo" | "busy" | "dirty" | "detached" | "recently_used",
    ) {
        super(message);
    }
}

/** The branch name setting with {id} and {title} filled in */
export const branchFor = (pattern: string, proposal: Proposal): string =>
    pattern.replaceAll("{id}", String(proposal.id)).replaceAll("{title}", slug(proposal.title) || "build");

export function buildPrompt(project: Project, proposal: Proposal, branch: string, instructions: string): string {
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
        `Branch name for this work: \`${branch}\``,
        ...(instructions.trim() ? ["", "## The owner's instructions", instructions.trim()] : []),
        "",
        "End with a short summary for the owner: what you built, anything left undone, and how to try it.",
    ].join("\n");
}

interface RepoBefore {
    readonly repo: string;
    readonly branch: string;
    readonly head: string;
    readonly branches: string;
}

const localBranches = (repo: string) => gitOk(repo, ["for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads/"]);

export class BuildService {
    private current: Promise<void> | null = null;

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly runYe: YeRunner,
    ) {}

    /** Why this proposal can't be built now, or null when it can; starts nothing */
    async check(proposalId: number): Promise<string | null> {
        try {
            await this.preflight(proposalId, { manual: true });
            return null;
        } catch (e) {
            if (e instanceof BuildError) return e.message;
            throw e;
        }
    }

    private async preflight(proposalId: number, opts: { readonly manual: boolean }) {
        const proposal = this.store.getProposal(proposalId);
        if (!proposal) throw new BuildError("No such proposal.", "not_found");
        if (proposal.status !== "go") throw new BuildError("Only proposals you said Go to are built.", "not_go");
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
            before.push({ repo, branch, head: await gitOk(repo, ["rev-parse", "HEAD"]), branches: await localBranches(repo) });
        }
        return { proposal, project, settings, before };
    }

    /** Checks it may build and returns at once; Ye runs in the background. `auto`: Timothy started it on his own */
    async start(proposalId: number, opts: { readonly manual: boolean; readonly auto?: boolean }): Promise<Build> {
        if (this.current) throw new BuildError("Timothy is already building something.", "busy");
        const { proposal, project, settings, before } = await this.preflight(proposalId, opts);

        const branch = branchFor(settings.build.branchName, proposal);
        const { model, effort } = settings.models.implementor;
        const build = this.store.startBuild({ proposalId, projectId: project.id, branch, model, auto: opts.auto });
        const started = performance.now();
        const trail = trailKey("build", build.id);
        const roots = [...project.codeFolders, ...project.docFolders];
        this.current = this.runYe({
            cwd: project.codeFolders[0]!,
            prompt: buildPrompt(project, proposal, branch, settings.build.instructions),
            model,
            effort,
            darioBaseUrl: settings.dario.baseUrl,
            timeoutMs: settings.build.maxMinutes * 60_000,
            onTool: (name, args) => pushStep(trail, stepFor(name, args, roots)),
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
                endTrail(trail);
                this.current = null;
            });
        return build;
    }

    /** For tests: wait until the running build is done */
    settled(): Promise<void> {
        return this.current ?? Promise.resolve();
    }
}

// What Ye left behind, as facts: the branches it made or moved, and a repo you'd find
// on another branch or with uncommitted changes
async function look(before: readonly RepoBefore[]): Promise<{ branches: BuiltBranch[]; problems: string[] }> {
    const branches: BuiltBranch[] = [];
    const problems: string[] = [];
    for (const b of before) {
        const known = new Map(b.branches.split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string]));
        for (const line of (await localBranches(b.repo)).split("\n").filter(Boolean)) {
            const [name, sha] = line.split(" ") as [string, string];
            if (known.get(name) === sha) continue;
            const commits = Number(await gitOk(b.repo, ["rev-list", "--count", `${b.head}..${name}`]));
            if (commits > 0) branches.push({ repo: b.repo, branch: name, base: b.branch, commits, existed: known.has(name) });
        }
        const on = await currentBranch(b.repo);
        if (on !== b.branch) problems.push(`${b.repo} is on ${on ?? "no branch"}, not ${b.branch}.`);
        if (!(await isClean(b.repo))) problems.push(`${b.repo} has uncommitted changes.`);
    }
    return { branches, problems };
}
