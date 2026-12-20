// Start working / Start dreaming: one session at a time that runs Go'd builds, or dreams
// about every project, one after another. Stop lets the current one finish, then ends.
// Nothing new starts while a freeze is open.
import { BuildError, type BuildService } from "./builds.ts";
import { DreamError, dreamSettled, startDream } from "./dreams.ts";
import type { FreezeService } from "./freeze.ts";
import type { SettingsService } from "./settings.ts";
import type { Build, Project, Proposal, Store } from "./store.ts";

export type WorkKind = "work" | "dream";

export class WorkError extends Error {
    constructor(
        message: string,
        readonly code: "busy" | "freeze_open" | "nothing_to_do",
    ) {
        super(message);
    }
}

interface Session {
    readonly kind: WorkKind;
    stopping: boolean;
    // Proposals this session already built or tried
    readonly tried: Set<number>;
}

export type Doing =
    | { readonly kind: "idle" }
    | { readonly kind: "freeze"; readonly closesAt: string }
    | { readonly kind: "building"; readonly project: string; readonly title: string; readonly since: string; readonly branch: string }
    | { readonly kind: "dreaming"; readonly projects: readonly string[] };

export interface QueueItem {
    readonly proposal: Proposal;
    readonly project: string;
    // Why it will be skipped, in plain words
    readonly blocked: string | null;
}

export interface Now {
    readonly doing: Doing;
    readonly session: { readonly kind: WorkKind; readonly stopping: boolean } | null;
    readonly nextFreezeAt: string | null;
    readonly queue: readonly QueueItem[];
    readonly failed: readonly { readonly proposal: Proposal; readonly project: string; readonly build: Build }[];
    readonly urgent: readonly { readonly proposal: Proposal; readonly project: string }[];
    readonly button: { readonly action: WorkKind | "stop"; readonly count: number; readonly disabled: string | null };
}

// Checking a repo spawns git; the Now page asks every few seconds
const CHECK_TTL_MS = 15_000;

export class WorkService {
    private session: Session | null = null;
    private running: Promise<void> | null = null;
    private readonly checked = new Map<number, { readonly at: number; readonly reason: string | null }>();

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly freeze: FreezeService,
        private readonly builds: BuildService,
    ) {}

    /** Go'd proposals waiting for a build, oldest Go first */
    queue(): Proposal[] {
        const latest = new Map(this.store.latestBuilds().map((b) => [b.proposalId, b]));
        return this.store
            .proposalsWithStatus(["go"])
            .filter((p) => {
                const b = latest.get(p.id);
                return !b || (b.status === "failed" && b.requeued);
            })
            .sort((a, b) => (a.decidedAt ?? "").localeCompare(b.decidedAt ?? "") || a.id - b.id);
    }

    /** Projects Timothy can dream about, the one dreamt about longest ago first */
    dreamable(): Project[] {
        const last = (p: Project) => this.store.dreamRuns(p.id, 1)[0]?.startedAt ?? "";
        return this.store
            .listProjects()
            .filter((p) => p.codeFolders.length + p.docFolders.length > 0)
            .map((p) => ({ p, at: last(p) }))
            .sort((a, b) => a.at.localeCompare(b.at))
            .map(({ p }) => p);
    }

    async start(kind: WorkKind): Promise<void> {
        if (this.session) throw new WorkError("Timothy is already working.", "busy");
        if (this.store.openFreeze()) throw new WorkError("Close the freeze first.", "freeze_open");
        if (kind === "work" && (await this.runnable()).length === 0) throw new WorkError("Nothing is ready to build.", "nothing_to_do");
        if (kind === "dream" && this.dreamable().length === 0) throw new WorkError("No project has a folder to read.", "nothing_to_do");
        // Checked again for real when its turn comes
        this.checked.clear();

        const session: Session = { kind, stopping: false, tried: new Set() };
        this.session = session;
        this.running = (kind === "work" ? this.work(session) : this.dream(session))
            .catch((e: Error) => console.error(`Work session failed: ${e.message}`))
            .finally(() => {
                this.session = null;
                this.running = null;
            });
    }

    /** Lets the current build or dream finish, then ends the session */
    stop(): void {
        if (this.session) this.session.stopping = true;
    }

    /** For tests: wait until the session is over */
    settled(): Promise<void> {
        return this.running ?? Promise.resolve();
    }

    private goOn(s: Session): boolean {
        return !s.stopping && !this.store.openFreeze();
    }

    private async work(s: Session): Promise<void> {
        while (this.goOn(s)) {
            const next = this.queue().find((p) => !s.tried.has(p.id));
            if (!next) return;
            s.tried.add(next.id);
            try {
                await this.builds.start(next.id, { manual: true });
            } catch (e) {
                // Blocked (a dirty repo, no repo…): skipped, it shows on the Now page
                if (e instanceof BuildError) continue;
                throw e;
            }
            await this.builds.settled();
        }
    }

    private async dream(s: Session): Promise<void> {
        for (const project of this.dreamable()) {
            if (!this.goOn(s)) return;
            try {
                startDream(project.id, { store: this.store, config: this.config });
            } catch (e) {
                // Already dreaming (started on its page) or its folders are gone
                if (e instanceof DreamError) continue;
                throw e;
            }
            await dreamSettled(project.id);
        }
    }

    private async blocked(proposalId: number): Promise<string | null> {
        const hit = this.checked.get(proposalId);
        if (hit && Date.now() - hit.at < CHECK_TTL_MS) return hit.reason;
        const reason = await this.builds.check(proposalId);
        this.checked.set(proposalId, { at: Date.now(), reason });
        return reason;
    }

    private async runnable(): Promise<Proposal[]> {
        const queue = this.queue();
        const reasons = await Promise.all(queue.map((p) => this.blocked(p.id)));
        return queue.filter((_, i) => reasons[i] === null);
    }

    /** Everything the Now page shows */
    async now(at = new Date()): Promise<Now> {
        const names = new Map(this.store.listProjects().map((p) => [p.id, p.name]));
        const name = (id: number) => names.get(id) ?? "";
        const open = this.store.openFreeze();
        const build = this.store.runningBuild();
        const dreams = this.store.runningDreams();

        const doing: Doing = build
            ? { kind: "building", project: name(build.projectId), title: this.store.getProposal(build.proposalId)?.title ?? "", since: build.startedAt, branch: build.branch }
            : dreams.length
              ? { kind: "dreaming", projects: dreams.map((d) => name(d.projectId)) }
              : open
                ? { kind: "freeze", closesAt: open.closesAt }
                : { kind: "idle" };

        // While Ye builds, that project's repos are mid-work: its other items are checked when their turn comes
        const queued = this.queue();
        const queue = await Promise.all(
            queued.map(async (p) => ({ proposal: p, project: name(p.projectId), blocked: build?.projectId === p.projectId ? null : await this.blocked(p.id) })),
        );
        const runnable = queue.filter((q) => q.blocked === null).length;

        const go = new Map(this.store.proposalsWithStatus(["go"]).map((p) => [p.id, p]));
        const failed = this.store
            .latestBuilds()
            .filter((b) => b.status === "failed" && !b.requeued && go.has(b.proposalId))
            .map((b) => ({ proposal: go.get(b.proposalId)!, project: name(b.projectId), build: b }));
        const urgent = this.store
            .proposalsWithStatus(["open"])
            .filter((p) => p.urgent)
            .map((p) => ({ proposal: p, project: name(p.projectId) }));

        const dreamable = this.dreamable().length;
        const s = this.session;
        const button: Now["button"] = s
            ? { action: "stop", count: 0, disabled: s.stopping ? "Stops when the current one is done." : null }
            : runnable > 0
              ? { action: "work", count: runnable, disabled: open ? "Close the freeze first." : null }
              : dreamable > 0
                ? { action: "dream", count: dreamable, disabled: open ? "Close the freeze first." : null }
                : { action: "dream", count: 0, disabled: "Add a project with a code or document folder first." };

        return {
            doing,
            session: s ? { kind: s.kind, stopping: s.stopping } : null,
            nextFreezeAt: open ? null : this.freeze.nextAt(at).toISOString(),
            queue,
            failed,
            urgent,
            button,
        };
    }

    /** Try again: a failed build's proposal goes back into the queue */
    retry(buildId: number): void {
        if (!this.store.requeueBuild(buildId)) throw new WorkError("Only a failed build can be tried again.", "nothing_to_do");
        const build = this.store.getBuild(buildId)!;
        this.checked.delete(build.proposalId);
    }
}
