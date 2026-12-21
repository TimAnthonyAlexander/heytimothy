// Your old uncommitted changes. When they keep Timothy out of a project he'd work in, he asks
// whether you're still on them. Put aside: his next build there has Ye stash them first, and
// he never puts them back by himself. Later he asks, and a small Ye run pops exactly that
// stash. The harness only reads git; Ye makes every change.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { currentBranch, git, isClean, repoRoot } from "./git.ts";
import type { SettingsService } from "./settings.ts";
import type { Project, Stash, Store } from "./store.ts";
import type { YeOutcome, YeRunner } from "./ye.ts";

const HOUR = 3_600_000;
const CHORE_MS = 10 * 60_000;
const LISTED_TTL_MS = 30_000;
const decisionKey = (projectId: number) => `aside.${projectId}`;

export type Answer = "leave" | "aside";

export class AsideError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "busy" | "blocked",
    ) {
        super(message);
    }
}

/** A project's uncommitted changes: in which repos, the newest change (ms), and what they look like now */
export interface Dirty {
    readonly repos: readonly string[];
    readonly since: number;
    readonly fingerprint: string;
}

/** A question: are you still working on these? */
export interface OldChanges {
    readonly projectId: number;
    readonly project: string;
    readonly since: string;
    readonly fingerprint: string;
}

export interface StashFile {
    readonly path: string;
    // null for a binary file
    readonly added: number | null;
    readonly removed: number | null;
    // An untracked file the stash took along
    readonly new: boolean;
}

export interface StashView {
    readonly id: number;
    readonly projectId: number;
    readonly project: string;
    readonly repo: string;
    readonly files: readonly StashFile[];
    readonly state: "aside" | "conflict" | "putting_back";
    readonly error: string | null;
    readonly createdAt: string;
}

/** The changed paths in `git status --porcelain=v2 -z` (a rename's new path) */
export function changedPaths(z: string): string[] {
    const parts = z.split("\0");
    const paths: string[] = [];
    for (let i = 0; i < parts.length; i++) {
        const e = parts[i]!;
        const fields = e.split(" ");
        if (e[0] === "1") paths.push(fields.slice(8).join(" "));
        else if (e[0] === "2") {
            paths.push(fields.slice(9).join(" "));
            i++;
        } else if (e[0] === "u") paths.push(fields.slice(10).join(" "));
        else if (e[0] === "?") paths.push(e.slice(2));
    }
    return paths;
}

export function fingerprint(parts: readonly string[]): string {
    const h = new Bun.CryptoHasher("sha1");
    for (const p of parts) h.update(`${p}\n`);
    return h.digest("hex");
}

/** `git stash show --numstat` and the untracked files' names as what's in a stash */
export function stashFiles(numstat: string, untracked: string): StashFile[] {
    const files: StashFile[] = numstat
        .split("\n")
        .filter(Boolean)
        .map((l) => {
            const [a, r, ...path] = l.split("\t");
            return { path: path.join("\t"), added: a === "-" ? null : Number(a), removed: r === "-" ? null : Number(r), new: false };
        });
    for (const path of untracked.split("\n").filter(Boolean)) files.push({ path, added: null, removed: null, new: true });
    return files;
}

/** Why the changes can't go back now, or null */
export function putBackBlocked(f: { readonly repo: string; readonly branch: string; readonly on: string | null; readonly clean: boolean; readonly listed: boolean; readonly building: boolean }): string | null {
    if (!f.listed) return "Those changes aren't set aside anymore.";
    if (f.building) return "Timothy is building there right now.";
    if (f.on !== f.branch) return `${f.repo} is on ${f.on ?? "no branch"}, not ${f.branch}.`;
    if (!f.clean) return `${f.repo} has uncommitted changes.`;
    return null;
}

/** Where `sha` is in the repo's stash list (stash@{n}), or null when it's gone */
async function stashIndex(repo: string, sha: string): Promise<number | null> {
    const r = await git(repo, ["stash", "list", "--format=%H"]);
    const i = r.out.split("\n").indexOf(sha);
    return i === -1 ? null : i;
}

/** The newest stash whose message is `message` */
async function findStash(repo: string, message: string): Promise<string | null> {
    const r = await git(repo, ["stash", "list", "--format=%H%x09%gs"]);
    const line = r.out.split("\n").find((l) => l.split("\t")[1]?.endsWith(`: ${message}`));
    return line ? line.split("\t")[0]! : null;
}

export const stashMessage = (since: number, title: string): string =>
    `Hey Timothy: your changes from ${new Date(since).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, set aside to build ${title}`;

/** What the builder is told first when it builds over your old changes */
export function asideInstructions(repos: readonly string[], message: string): string {
    return [
        "## First, set the owner's old changes aside",
        "These repositories hold the owner's old uncommitted changes. Before anything else, stash them in each, untracked files included, with exactly this message, and never restore them (the owner decides that later):",
        ...repos.map((r) => `- ${r}`),
        "",
        `\`git stash push --include-untracked -m "${message}"\``,
    ].join("\n");
}

/** The only risky commands a put-back may run: the pop itself, and undoing a pop that clashed */
export const putBackCommands = (index: number): string[] => [`git stash pop stash@{${index}}`, "git reset --hard"];

export function putBackPrompt(s: Stash, index: number): string {
    return [
        `Put the owner's set-aside changes back in ${s.repo}. Do nothing else.`,
        "",
        `They're the stash with the commit ${s.sha} ("${s.message}"), now \`stash@{${index}}\`. The repository is on ${s.branch} with no uncommitted changes.`,
        `Run exactly \`git stash pop stash@{${index}}\`, as a command of its own.`,
        "If it doesn't apply cleanly, don't force it and don't resolve anything: run exactly `git reset --hard` as a command of its own (the tree was clean before, so that only undoes the failed pop; git keeps the stash when pop fails), and end with a line starting with CONFLICT: that says which files clashed.",
        "Don't commit, switch branches or touch any other stash.",
    ].join("\n");
}

export class Aside {
    private readonly asks = new Map<number, OldChanges>();
    private readonly putting = new Map<number, Promise<void>>();
    private readonly files = new Map<number, StashFile[]>();
    private readonly listed = new Map<number, { readonly at: number; readonly ok: boolean }>();

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly runYe: YeRunner,
    ) {}

    /** The project's uncommitted changes, or null when every repo is clean */
    async dirty(project: Project): Promise<Dirty | null> {
        const roots = await Promise.all(project.codeFolders.map(repoRoot));
        const repos: string[] = [];
        const parts: string[] = [];
        let since = 0;
        for (const repo of [...new Set(roots.filter((r): r is string => r !== null))]) {
            const status = await git(repo, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]);
            const paths = changedPaths(status.out);
            if (status.code !== 0 || paths.length === 0) continue;
            repos.push(repo);
            const mtimes = await Promise.all(paths.map((p) => stat(join(repo, p)).then((s) => s.mtimeMs, () => 0)));
            since = Math.max(since, ...mtimes);
            parts.push(repo, status.out, ...mtimes.map(String));
        }
        return repos.length ? { repos, since, fingerprint: fingerprint(parts) } : null;
    }

    private decision(projectId: number): { readonly fingerprint: string; readonly answer: Answer } | null {
        const raw = this.store.getState(decisionKey(projectId));
        return raw ? (JSON.parse(raw) as { fingerprint: string; answer: Answer }) : null;
    }

    /** The changes the next build may set aside: you said so, and they haven't changed since */
    async allowed(project: Project): Promise<Dirty | null> {
        if (this.config.effective(project.id).auto.oldChanges === "never_touch") return null;
        const d = this.decision(project.id);
        if (d?.answer !== "aside") return null;
        const dirty = await this.dirty(project);
        return dirty?.fingerprint === d.fingerprint ? dirty : null;
    }

    /**
     * For a project with uncommitted changes where he'd work (`due`): asks about them when
     * they're old enough and you haven't answered for them as they are. True when you said
     * put them aside, so he may build there.
     */
    async consider(project: Project, at: number, due: boolean): Promise<boolean> {
        const settings = this.config.effective(project.id).auto;
        const dirty = settings.oldChanges === "never_touch" ? null : await this.dirty(project);
        this.asks.delete(project.id);
        if (!dirty) return false;
        const d = this.decision(project.id);
        if (d?.fingerprint === dirty.fingerprint) return d.answer === "aside";
        if (due && dirty.since > 0 && at - dirty.since >= settings.staleAfterHours * HOUR) {
            this.asks.set(project.id, { projectId: project.id, project: project.name, since: new Date(dirty.since).toISOString(), fingerprint: dirty.fingerprint });
        }
        return false;
    }

    questions(): OldChanges[] {
        return [...this.asks.values()];
    }

    /** Leave them alone, or put them aside; remembered until the changes change */
    answer(projectId: number, fingerprint: string, answer: Answer): void {
        this.store.setState(decisionKey(projectId), JSON.stringify({ fingerprint, answer }));
        this.asks.delete(projectId);
    }

    /** After a build that was to set changes aside: finds each stash Ye made and keeps it; what's missing, as problems */
    async afterBuild(buildId: number, projectId: number, aside: { readonly repos: readonly string[]; readonly message: string; readonly branches: ReadonlyMap<string, string> }): Promise<string[]> {
        this.store.setState(decisionKey(projectId), null);
        const problems: string[] = [];
        for (const repo of aside.repos) {
            const sha = await findStash(repo, aside.message);
            if (sha) this.store.addStash({ projectId, buildId, repo, sha, message: aside.message, branch: aside.branches.get(repo) ?? "" });
            else problems.push(`Your changes in ${repo} weren't set aside as asked.`);
        }
        return problems;
    }

    private async isListed(s: Stash): Promise<boolean> {
        const hit = this.listed.get(s.id);
        if (hit && Date.now() - hit.at < LISTED_TTL_MS) return hit.ok;
        const ok = (await stashIndex(s.repo, s.sha)) !== null;
        this.listed.set(s.id, { at: Date.now(), ok });
        return ok;
    }

    private async filesOf(s: Stash): Promise<StashFile[]> {
        const known = this.files.get(s.id);
        if (known) return known;
        const numstat = await git(s.repo, ["stash", "show", "--numstat", s.sha]);
        const untracked = await git(s.repo, ["show", "--format=", "--name-only", `${s.sha}^3`]);
        const files = stashFiles(numstat.code === 0 ? numstat.out : "", untracked.code === 0 ? untracked.out : "");
        this.files.set(s.id, files);
        return files;
    }

    /** Changes set aside that wait for you; one that's gone from the repo (you popped it) is forgotten */
    async stashes(): Promise<StashView[]> {
        const names = new Map(this.store.listProjects().map((p) => [p.id, p.name]));
        const out: StashView[] = [];
        for (const s of this.store.stashes(["aside", "conflict"])) {
            const putting = this.putting.has(s.id);
            if (!putting && !(await this.isListed(s))) {
                this.store.setStashState(s.id, "gone");
                continue;
            }
            out.push({
                id: s.id,
                projectId: s.projectId,
                project: names.get(s.projectId) ?? "",
                repo: s.repo,
                files: await this.filesOf(s),
                state: putting ? "putting_back" : s.state === "conflict" ? "conflict" : "aside",
                error: s.error,
                createdAt: s.createdAt,
            });
        }
        return out;
    }

    keep(id: number): void {
        const s = this.store.getStash(id);
        if (!s || (s.state !== "aside" && s.state !== "conflict")) throw new AsideError("No such changes set aside.", "not_found");
        this.store.setStashState(id, "kept");
    }

    /** Put back: a short Ye run pops exactly that stash, only on your branch with a clean tree; returns at once */
    async putBack(id: number): Promise<void> {
        const s = this.store.getStash(id);
        if (!s || (s.state !== "aside" && s.state !== "conflict")) throw new AsideError("No such changes set aside.", "not_found");
        if (this.putting.has(id)) throw new AsideError("They're already going back.", "busy");
        const index = await stashIndex(s.repo, s.sha);
        const reason = putBackBlocked({
            repo: s.repo,
            branch: s.branch,
            on: await currentBranch(s.repo),
            clean: await isClean(s.repo).catch(() => false),
            listed: index !== null,
            building: this.store.runningBuild()?.projectId === s.projectId,
        });
        if (index === null) this.store.setStashState(id, "gone");
        if (reason) throw new AsideError(reason, "blocked");

        const settings = this.config.effective(s.projectId);
        const { model, effort } = settings.models.chores;
        const started = performance.now();
        // Ye's AUTO mode asks before `git stash pop` and `git reset --hard`, and a headless run can't ask: exactly these are allowed
        const allow = putBackCommands(index!);
        const run = this.runYe({ cwd: s.repo, prompt: putBackPrompt(s, index!), model, effort, darioBaseUrl: settings.dario.baseUrl, timeoutMs: CHORE_MS, allow })
            .catch((e: Error): YeOutcome => ({ ok: false, result: "", error: e.message, turns: 0, inputTokens: 0, outputTokens: 0 }))
            .then(async (out) => {
                this.store.recordLlmCall({ purpose: "chore", model, inputTokens: out.inputTokens, outputTokens: out.outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: Math.round(performance.now() - started), ok: out.ok });
                this.listed.delete(id);
                if ((await stashIndex(s.repo, s.sha)) === null) this.store.setStashState(id, "back");
                // The line already says they didn't go back; only a reason is worth adding
                else this.store.setStashState(id, "conflict", (out.result.match(/CONFLICT:.*/)?.[0] ?? out.error)?.trim() || null);
            })
            .finally(() => this.putting.delete(id));
        this.putting.set(id, run);
    }

    /** For tests: wait until the changes are back (or not) */
    settled(id: number): Promise<void> {
        return this.putting.get(id) ?? Promise.resolve();
    }
}
