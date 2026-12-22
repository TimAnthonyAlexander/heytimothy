// The implementor: Ye builds one Go'd proposal and does its own git work, told how by the
// owner's build instructions. The harness only looks: before, that every repo is clean;
// after, which branches Ye made or moved. Paused, Ye puts its work away in the same session,
// and the build is parked until you're done; then that session continues.
import { asideInstructions, stashMessage, type Aside } from "./aside.ts";
import { collectShots, shotsAsk } from "./browse.ts";
import { currentBranch, gitOk, isClean, lastActivity, repoRoot, slug } from "./git.ts";
import type { SettingsService } from "./settings.ts";
import type { Build, BuiltBranch, Hold, Project, Proposal, Store } from "./store.ts";
import { endTrail, maskSecrets, pushStep, stepFor, trailKey } from "./trail.ts";
import type { YeOutcome, YeRunner } from "./ye.ts";

export class BuildError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "not_go" | "no_repo" | "busy" | "dirty" | "detached" | "recently_used" | "not_back" | "off" | "review",
    ) {
        super(message);
    }
}

/** A paused build being put away, then the project handed back to you */
export interface HandBack {
    readonly projectId: number;
    readonly project: string;
    readonly phase: "putting_back" | "yours";
    // What the harness found wrong afterwards, in plain words
    readonly problems: readonly string[];
    readonly at: string;
}

// Until Ye used one of these, a paused build has changed nothing and there's nothing to put away
const CHANGING = new Set(["Edit", "Write", "Bash"]);
const WRAP_UP_MS = 15 * 60_000;

// Shell commands that only look. Ye nearly always starts with `git status`, `ls` and `cat`, so
// counting every Bash as a change would make a pause right after the start run a wrap-up for nothing.
const LOOKING = new Set(["ls", "cat", "head", "tail", "grep", "rg", "pwd", "echo", "wc", "which", "file", "stat", "tree", "cd", "true", "type"]);
const GIT_LOOKING = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "blame", "grep", "shortlog", "describe"]);

function onlyLooks(command: string): boolean {
    // Output into a file (other than /dev/null or another stream), or a command inside a command: not just looking
    const quiet = command.replace(/\d*>&\d+/g, "").replace(/[\d&]?>>?\s*\/dev\/null/g, "");
    if (/[`>]|\$\(/.test(quiet)) return false;
    return command
        .split(/&&|\|\||[;|\n]/)
        .map((part) => part.trim().split(/\s+/).filter(Boolean))
        .filter((words) => words.length > 0)
        .every((words) => {
            const [first, ...rest] = words[0] === "xargs" ? words.slice(1) : words;
            if (!first) return true;
            if (first === "find") return !rest.some((w) => /^-(delete|exec|execdir|ok|fprint.*)$/.test(w));
            if (first === "sed") return rest[0] === "-n" && !rest.some((w) => w.startsWith("-i"));
            if (first !== "git") return LOOKING.has(first);
            const [sub, ...args] = rest.filter((w, i) => !(i === 0 && w === "--no-pager"));
            if (sub === "branch") return args.every((a) => ["--show-current", "-a", "-v", "-vv", "--list", "-r", "--all"].includes(a));
            if (sub === "stash") return args[0] === "list" || args[0] === "show";
            if (sub === "remote") return args.every((a) => a === "-v");
            return sub !== undefined && GIT_LOOKING.has(sub);
        });
}

/** Whether a tool Ye started may have changed the project */
export function changes(name: string, args: unknown): boolean {
    if (!CHANGING.has(name)) return false;
    if (name !== "Bash") return true;
    const command = (args as { command?: unknown } | null)?.command;
    return typeof command !== "string" || !onlyLooks(command);
}

/** The branch name setting with {id} and {title} filled in */
export const branchFor = (pattern: string, proposal: Proposal): string =>
    pattern.replaceAll("{id}", String(proposal.id)).replaceAll("{title}", slug(proposal.title) || "build");

export function buildPrompt(project: Project, proposal: Proposal, branch: string, instructions: string, first?: string): string {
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
        ...(first ? ["", first] : []),
        ...(instructions.trim() ? ["", "## The owner's instructions", instructions.trim()] : []),
        "",
        SUMMARY_ASK,
    ].join("\n");
}

// The owner reviews each change before the next one in the project is built, so the summary is what they test it by
const SUMMARY_ASK =
    "End with a short summary for the owner: what you built, anything left undone, and how to try it. If the tests or the typecheck still fail, or something is left undone, add a line starting with PROBLEM: for each.";

/** Lines of Ye's summary that say something is wrong ("PROBLEM: the tests fail") */
export function summaryProblems(summary: string | null): string[] {
    if (!summary) return [];
    return summary
        .split("\n")
        .map((l) => l.replace(/^[\s>*_-]*(\*\*|__)?/, "").match(/^PROBLEMS?:?(\*\*|__)?:?\s*(.+)$/)?.[2]?.trim())
        .filter((l): l is string => !!l && !/^none\.?$/i.test(l));
}

/** Told to a sent-back build's Ye when its session is still there */
export function reworkPrompt(before: readonly { readonly repo: string; readonly branch: string }[], branch: string, comment: string, first?: string): string {
    return [
        "The owner reviewed your change and sent it back with this comment:",
        "",
        ...comment.split("\n").map((l) => `> ${l}`),
        "",
        `Continue on your branch \`${branch}\`: switch to it in the repositories you changed, make what they ask for, commit there, and keep to the same instructions as before.`,
        "",
        "Every repository is on the owner's branch now:",
        ...onBranches(before),
        ...(first ? ["", first] : []),
        "",
        "When you're done, switch each back to that branch, with no uncommitted changes.",
        `${SUMMARY_ASK} The summary is about the whole change as it is now, with its "How to try it" part.`,
    ].join("\n");
}

/** Added to a fresh build prompt when a sent-back build's session is gone */
export const reworkNote = (branch: string, comment: string): string =>
    [
        "## Sent back",
        `An earlier run built this on \`${branch}\`, and the owner reviewed it and sent it back with this comment:`,
        "",
        ...comment.split("\n").map((l) => `> ${l}`),
        "",
        `That run's session is gone. Look at what's on \`${branch}\` first (its commits over the branch it was built from), then continue on it: make what they ask for and commit there. Your summary is about the whole change as it is now.`,
    ].join("\n");

const onBranches = (before: readonly { readonly repo: string; readonly branch: string }[]) => before.map((b) => `- ${b.repo}: ${b.branch}`);

/** Told to a paused build's Ye, in its own session */
export function wrapUpPrompt(before: readonly { readonly repo: string; readonly branch: string }[], branch: string): string {
    return [
        "Stop building: the owner paused you because they need this project now.",
        `- Commit your work in progress on your own branch (\`${branch}\`) in every repository you changed, in a commit whose message starts with "WIP:".`,
        "- Then switch every repository back to the branch the owner was on, with no uncommitted changes:",
        ...onBranches(before),
        "- Do nothing else, and leave any stash alone. You'll continue later.",
    ].join("\n");
}

/** Told to a parked build's Ye when it continues its session */
export function resumePrompt(before: readonly { readonly repo: string; readonly branch: string }[], branch: string, first?: string, committed = true): string {
    return [
        "Continue where you left off: the owner's pause is over.",
        committed
            ? `Your work in progress is committed on \`${branch}\`. Switch back to it in the repositories you changed, finish the work, and keep to the same instructions as before.`
            : `Nothing of your work was committed before the pause, so start the work again on \`${branch}\` (make it if it doesn't exist), finish it, and keep to the same instructions as before.`,
        "",
        "Every repository is on the owner's branch now:",
        ...onBranches(before),
        ...(first ? ["", first] : []),
        "",
        "When you're done, switch each back to that branch, with no uncommitted changes, and end with the short summary for the owner.",
    ].join("\n");
}

interface RepoBefore {
    readonly repo: string;
    readonly branch: string;
    readonly head: string;
    readonly branches: string;
}

const localBranches = (repo: string) => gitOk(repo, ["for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads/"]);

const failed = (e: Error): YeOutcome => ({ ok: false, result: "", error: e.message, turns: 0, inputTokens: 0, outputTokens: 0 });

export class BuildService {
    private current: Promise<void> | null = null;
    private run: { readonly abort: AbortController; changed: boolean; hold: Hold | null } | null = null;
    /** The last paused build being put away or handed back */
    handBack: HandBack | null = null;
    /** Timothy's home, where screenshots of a change are kept; null: none are taken */
    home: string | null = null;

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly runYe: YeRunner,
        private readonly aside: Aside | null = null,
        // Whether Ye still has a session on disk, so a sent-back build can continue it
        private readonly sessionKnown: (id: string) => boolean = () => true,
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
        const latest = this.store.latestBuild(proposalId);
        const parked = latest?.status === "paused" ? latest : null;
        // You sent its last build back: this one continues that branch with your comment
        const review = latest?.status === "done" ? this.store.reviewOfBuild(latest.id) : null;
        const sentBack = review?.state === "changed" ? { review, build: latest! } : null;
        // One change at a time per project: the next waits until you've answered about the last
        const waiting = this.store.reviews(["waiting", "merging"]).find((r) => r.projectId === proposal.projectId);
        if (waiting) throw new BuildError(`${this.store.getProposal(waiting.proposalId)?.title ?? "A change"} waits for your review.`, "review");
        // One you sent back is the project's next build
        const first = this.store.reviews(["changed"]).find((r) => r.projectId === proposal.projectId && r.proposalId !== proposalId);
        if (first) throw new BuildError(`${this.store.getProposal(first.proposalId)?.title ?? "The change you sent back"} goes first: you sent it back.`, "review");
        const mine = parked ?? sentBack?.build;
        const his = new Set(mine ? [mine.branch, ...mine.branches.map((b) => b.branch)] : []);

        const roots = await Promise.all(project.codeFolders.map(repoRoot));
        const repos = [...new Set(roots.filter((r): r is string => r !== null))];
        if (repos.length === 0) throw new BuildError("None of the project's code folders is a git repository.", "no_repo");
        const before: RepoBefore[] = [];
        // Your old changes he may set aside, looked at only when a repo isn't clean
        let aside: Awaited<ReturnType<Aside["allowed"]>> | undefined;
        for (const repo of repos) {
            const branch = await currentBranch(repo);
            if (!branch) throw new BuildError(`${repo} isn't on a branch.`, "detached");
            if (his.has(branch)) throw new BuildError(`${repo} is still on ${branch}.`, "not_back");
            if (!(await isClean(repo))) {
                aside ??= this.aside ? await this.aside.allowed(project) : null;
                if (!aside?.repos.includes(repo)) throw new BuildError(`${repo} has uncommitted changes. Commit or stash them first.`, "dirty");
            }
            if (!opts.manual && Date.now() / 1000 - (await lastActivity(repo)) < settings.build.quietMinutes * 60) {
                throw new BuildError(`You worked in ${repo} recently.`, "recently_used");
            }
            before.push({ repo, branch, head: await gitOk(repo, ["rev-parse", "HEAD"]), branches: await localBranches(repo) });
        }
        // Looked at last: it may have been switched off while git was asked
        if (this.store.getProject(project.id)?.off) throw new BuildError(`${project.name} is switched off.`, "off");
        return { proposal, project, settings, before, parked, sentBack, aside: aside ?? null };
    }

    /**
     * Checks it may build and returns at once; Ye runs in the background. A parked build
     * continues its Ye session. `auto`: Timothy started it on his own.
     */
    async start(proposalId: number, opts: { readonly manual: boolean; readonly auto?: boolean }): Promise<Build> {
        if (this.current) throw new BuildError("Timothy is already building something.", "busy");
        const { proposal, project, settings, before, parked, sentBack, aside } = await this.preflight(proposalId, opts);

        const branch = parked?.branch ?? sentBack?.build.branches[0]?.branch ?? sentBack?.build.branch ?? branchFor(settings.build.branchName, proposal);
        const { model, effort } = settings.models.implementor;
        // A rework (or a paused one going on) answers the review you sent back
        const reviewId = sentBack?.review.id ?? parked?.reviewId ?? null;
        const comment = sentBack?.review.comment ?? parked?.comment ?? null;
        const build = this.store.startBuild({ proposalId, projectId: project.id, branch, model, auto: opts.auto, reviewId, comment });
        // Working there again: "it's yours" isn't true anymore
        if (this.handBack?.projectId === project.id) this.handBack = null;
        const started = performance.now();
        const trail = trailKey("build", build.id);
        const folders = { code: project.codeFolders, docs: project.docFolders };
        const setAside = aside && { repos: aside.repos, message: stashMessage(aside.since, proposal.title), branches: new Map(before.map((b) => [b.repo, b.branch])) };
        const first = setAside ? asideInstructions(setAside.repos, setAside.message) : undefined;
        // Whether the pause left any work on his branch (the wrap-up commits it; nothing to commit, nothing there)
        const committed = !!parked?.branches.some((b) => b.commits > 0);
        // A sent-back build continues Ye's session when Ye still has it, else starts fresh with a note
        const reworkSession = sentBack?.build.yeSession && this.sessionKnown(sentBack.build.yeSession) ? sentBack.build.yeSession : undefined;
        const prompt = sentBack
            ? reworkSession
                ? reworkPrompt(before, branch, sentBack.review.comment ?? "", first)
                : `${buildPrompt(project, proposal, branch, settings.build.instructions, first)}\n\n${reworkNote(branch, sentBack.review.comment ?? "")}`
            : parked?.yeSession
              ? resumePrompt(before, branch, first, committed)
              : parked?.comment
                ? `${buildPrompt(project, proposal, branch, settings.build.instructions, first)}\n\n${reworkNote(branch, parked.comment)}`
                : parked && committed
                ? `${buildPrompt(project, proposal, branch, settings.build.instructions, first)}\n\nAn earlier run of yours on this was paused; its work in progress is committed on \`${branch}\`. Switch to that branch and continue from there.`
                : buildPrompt(project, proposal, branch, settings.build.instructions, first);
        const session = parked?.yeSession ?? reworkSession;
        // Screenshots of the change, for the review and the presentation
        const job = `build-${build.id}`;
        const shooting = this.home !== null && settings.browser.enabled && settings.build.screenshots;
        const asked = shooting ? `${prompt}\n\n${shotsAsk(job)}` : prompt;
        const run = { abort: new AbortController(), changed: false, hold: null as Hold | null };
        this.run = run;
        const ye = (prompt: string, timeoutMs: number, resume?: string, signal?: AbortSignal) =>
            this.runYe({
                cwd: project.codeFolders[0]!,
                prompt,
                model,
                effort,
                darioBaseUrl: settings.dario.baseUrl,
                timeoutMs,
                resume,
                signal,
                onTool: (name, args) => {
                    if (changes(name, args)) run.changed = true;
                    pushStep(trail, stepFor(name, args, folders));
                },
            }).catch(failed);
        const record = (purpose: string, out: YeOutcome, since: number) =>
            this.store.recordLlmCall({
                purpose,
                model,
                // Cache reads apart, so the daily budget can weigh them lightly
                inputTokens: out.inputTokens - (out.cacheReadTokens ?? 0),
                outputTokens: out.outputTokens,
                cacheReadTokens: out.cacheReadTokens ?? 0,
                cacheWriteTokens: 0,
                durationMs: Math.round(performance.now() - since),
                ok: out.ok,
                projectId: project.id,
                auto: !!opts.auto,
            });

        this.current = ye(asked, settings.build.maxMinutes * 60_000, session, run.abort.signal)
            .then(async (out) => {
                record("build", out, started);
                if (shooting) collectShots(this.home!, job);
                let wrap: YeOutcome | null = null;
                if (run.hold && run.changed) {
                    // Its own session when Ye named one; otherwise a fresh run told the branches
                    const since = performance.now();
                    wrap = await ye(wrapUpPrompt(before, branch), WRAP_UP_MS, out.sessionId);
                    record("pause", wrap, since);
                }
                const looked = await look(before, parked || reviewId !== null ? branch : undefined).catch((e: Error) => ({
                    branches: [],
                    moved: 0,
                    problems: [`Couldn't look at the repositories: ${e.message}`],
                }));
                // Ye's errors may quote a command line: never with a secret in it
                const problems = [
                    ...(wrap && !wrap.ok ? [`Putting it away went wrong: ${wrap.error}`] : []),
                    ...(setAside ? await this.aside!.afterBuild(build.id, project.id, setAside) : []),
                    ...looked.problems,
                ].map(maskSecrets);
                const commits = looked.branches.reduce((n, b) => n + b.commits, 0);
                // A rework has the earlier commits on its branch already: it must add some
                const nothingNew = reviewId !== null && looked.moved === 0;
                const error = out.error ?? (out.ok && commits === 0 ? "Ye made no commits." : out.ok && nothingNew ? "Ye made no new commits." : undefined);
                const result = {
                    ok: out.ok && commits > 0 && !nothingNew,
                    error: error && maskSecrets(error),
                    summary: out.result ? maskSecrets(out.result) : undefined,
                    branches: looked.branches,
                    problems,
                    yeSession: out.sessionId,
                    turns: out.turns + (wrap?.turns ?? 0),
                    inputTokens: out.inputTokens + (wrap?.inputTokens ?? 0),
                    outputTokens: out.outputTokens + (wrap?.outputTokens ?? 0),
                };
                if (!run.hold) {
                    this.store.finishBuild(build.id, result);
                    this.reviewAfter(build.id, reviewId, result.ok, result.error);
                    return;
                }
                this.store.parkBuild(build.id, { ...result, ok: false, error: "Paused." }, run.hold);
                this.handBack = { projectId: project.id, project: project.name, phase: "yours", problems, at: new Date().toISOString() };
            })
            .finally(() => {
                endTrail(trail);
                this.current = null;
                this.run = null;
            });
        return build;
    }

    /**
     * A finished build waits for your review; a rework that worked closes the review it answered,
     * one that didn't puts that review back in front of you with what went wrong.
     */
    private reviewAfter(buildId: number, reviewId: number | null, ok: boolean, error: string | undefined): void {
        if (ok) {
            if (reviewId !== null) this.store.updateReview(reviewId, { state: "reworked" });
            this.store.addReview(buildId);
            return;
        }
        if (reviewId === null) return;
        const said = error === "Ye made no new commits." ? "it came back without any new commits" : (error ?? "it failed");
        this.store.updateReview(reviewId, {
            state: "waiting",
            decidedAt: null,
            decidedBy: null,
            note: `I couldn't finish what you asked for: ${said}. Anything I did commit is on the branch.`,
        });
    }

    /** Pause: stops Ye, has it put its work away, and parks the build until `hold` is over. False when nothing is building */
    pause(hold: Hold): boolean {
        const run = this.run;
        if (!run || run.hold) return false;
        run.hold = hold;
        const project = this.store.getProject(this.store.runningBuild()?.projectId ?? -1);
        if (project) this.handBack = { projectId: project.id, project: project.name, phase: "putting_back", problems: [], at: new Date().toISOString() };
        run.abort.abort();
        return true;
    }

    /** For tests: wait until the running build is done */
    settled(): Promise<void> {
        return this.current ?? Promise.resolve();
    }
}

// What Ye left behind, as facts: the branches it made or moved (and `keep`, a continued
// build's branch, even unmoved), and a repo you'd find on another branch or with
// uncommitted changes
async function look(before: readonly RepoBefore[], keep?: string): Promise<{ branches: BuiltBranch[]; moved: number; problems: string[] }> {
    const branches: BuiltBranch[] = [];
    const problems: string[] = [];
    // Branches Ye made or moved during this run (not just kept)
    let moved = 0;
    for (const b of before) {
        const known = new Map(b.branches.split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string]));
        for (const line of (await localBranches(b.repo)).split("\n").filter(Boolean)) {
            const [name, sha] = line.split(" ") as [string, string];
            if (known.get(name) === sha && name !== keep) continue;
            const commits = Number(await gitOk(b.repo, ["rev-list", "--count", `${b.head}..${name}`]));
            if (commits > 0) branches.push({ repo: b.repo, branch: name, base: b.branch, commits, existed: known.has(name) });
            if (commits > 0 && known.get(name) !== sha) moved++;
        }
        const on = await currentBranch(b.repo);
        if (on !== b.branch) problems.push(`${b.repo} is on ${on ?? "no branch"}, not ${b.branch}.`);
        if (!(await isClean(b.repo))) problems.push(`${b.repo} has uncommitted changes.`);
    }
    return { branches, moved, problems };
}
