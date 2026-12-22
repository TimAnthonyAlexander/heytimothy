// Start working / Start dreaming: one session at a time that runs Go'd builds, or dreams
// about every project, one after another. Stop lets the current one finish, then ends.
// Nothing new starts while a freeze is open. A pause holds back automatic starts until a time.
// The scheduler (schedule.ts) starts sessions on his own; the buttons ignore all of it.
// Pause work puts a build away and parks it until you're done with the project. A project you
// switch off is left alone: no dreams, no builds, nothing in the queue.
import type { Aside, OldChanges, StashView } from "./aside.ts";
import { BuildError, type BuildService, type HandBack } from "./builds.ts";
import { DreamError, dreamSettled, startDream, stopDream } from "./dreams.ts";
import type { FreezeService } from "./freeze.ts";
import { introOffered } from "./intro.ts";
import type { SettingsService } from "./settings.ts";
import { lastActivity, repoRoot } from "./git.ts";
import type { Build, Hold, Project, Proposal, Store } from "./store.ts";
import { recentSteps, tallyOf, trailKey, type Step, type Tally } from "./trail.ts";
import { limitsAt, type UsageService, type UsageView } from "./usage.ts";
import type { YeRunner } from "./ye.ts";

export type WorkKind = "work" | "dream";

/** How long you need the project when you pause his build: "until I'm done" ends when the signs say you left */
export type Need = "15m" | "1h" | "today" | "done";
export const NEEDS: readonly Need[] = ["15m", "1h", "today", "done"];

export function holdFor(need: Need, at: Date): Hold {
    if (need === "done") return { until: null, done: true };
    const until = new Date(at);
    if (need === "today") until.setHours(24, 0, 0, 0);
    else until.setTime(at.getTime() + (need === "15m" ? 15 : 60) * 60_000);
    return { until: until.toISOString(), done: false };
}

/** What the menu bar item and the widget need to know, cheaply */
export interface Presence {
    readonly working: boolean;
    readonly line: string | null;
    // What Pause does now: put a build away, or stop a dream; null when there's nothing to pause
    readonly pause: "build" | "dream" | null;
    // The widget setting
    readonly widget: boolean;
}

export class WorkError extends Error {
    constructor(
        message: string,
        readonly code: "busy" | "freeze_open" | "nothing_to_do" | "off",
    ) {
        super(message);
    }
}

interface Session {
    readonly kind: WorkKind;
    stopping: boolean;
    // A dream about one project you asked for by hand runs even during a freeze
    readonly duringFreeze: boolean;
    // Proposals this session already built or tried
    readonly tried: Set<number>;
    // Projects you paused him in: he moves on to others
    readonly skip: Set<number>;
    // Started by Timothy on his own
    readonly auto: AutoStart | null;
}

/** A session Timothy starts on his own */
export interface AutoStart {
    // Only these projects
    readonly projects: readonly number[];
    // Asked before each build or dream: go on, skip this project, or end the session
    readonly gate: (projectId: number) => Promise<"go" | "skip" | "end">;
}

export type Doing =
    | { readonly kind: "idle" }
    | { readonly kind: "freeze"; readonly closesAt: string }
    | { readonly kind: "building"; readonly projectId: number; readonly project: string; readonly title: string; readonly since: string; readonly branch: string }
    | { readonly kind: "dreaming"; readonly projectIds: readonly number[]; readonly projects: readonly string[]; readonly since: string };

/** When Timothy works next on his own, or what holds him back */
export type Next =
    // `until` null: until you resume
    | { readonly kind: "paused"; readonly until: string | null }
    // Working on his own is off: only the buttons start work
    | { readonly kind: "manual" }
    | { readonly kind: "freeze" }
    // A session is running; `auto`: one he started himself. `hoursAt`, for one you started:
    // when his own hours begin again after it (null: they're on now, or never within a week)
    | { readonly kind: "working"; readonly auto: boolean; readonly hoursAt: string | null }
    // Outside his hours, or nothing is due before then
    | { readonly kind: "at"; readonly at: string }
    // The daytime limit is reached; `until` null: not within a week
    | { readonly kind: "capped"; readonly done: number; readonly cap: number; readonly until: string | null }
    | { readonly kind: "battery"; readonly percent: number }
    // Your 5-hour window is over the limit for now (by day or night); `resetAt` null: dario doesn't say
    | { readonly kind: "window"; readonly used: number; readonly resetAt: string | null }
    // Your weekly window is over its limit
    | { readonly kind: "week"; readonly used: number; readonly resetAt: string | null }
    // Everything there is to do is in projects you're working in; `changes`: all of them hold uncommitted changes
    | { readonly kind: "waiting"; readonly projects: readonly string[]; readonly changes: boolean }
    // What's left to do is in projects whose daily budget is used up; `at`: when he may go on (tomorrow, in his hours)
    | { readonly kind: "budget"; readonly projects: readonly string[]; readonly at: string | null }
    // What's left to build waits behind a change you haven't reviewed yet, per project
    | { readonly kind: "review"; readonly projects: readonly { readonly project: string; readonly title: string }[] }
    | { readonly kind: "nothing" }
    // Within the minute
    | { readonly kind: "soon" };

export interface QueueItem {
    readonly proposal: Proposal;
    readonly project: string;
    // Why it will be skipped, in plain words
    readonly blocked: string | null;
}

/** What Timothy knows about a project, for what he says about it and where it sits around him */
export interface ProjectFacts {
    readonly id: number;
    readonly name: string;
    // It has folders he can read, and it's on
    readonly dreamable: boolean;
    // You switched it off: he leaves it alone
    readonly off: boolean;
    // When he last dreamt about it or built in it
    readonly lastWorkAt: string | null;
    // The newest commit or branch switch in its repos; null without a repo
    readonly lastChangeAt: string | null;
}

export interface Now {
    readonly doing: Doing;
    // What the running build or dream is doing, newest first, in plain words; repeats collapse
    readonly trail: readonly Step[];
    // What it did so far (reads, searches, edits, commands); null when nothing runs
    readonly tally: Tally | null;
    // Every project; the ones he can dream about first, in the order he would
    readonly projects: readonly ProjectFacts[];
    readonly session: { readonly kind: WorkKind; readonly stopping: boolean; readonly auto: boolean } | null;
    readonly nextFreezeAt: string | null;
    readonly next: Next;
    readonly queue: readonly QueueItem[];
    readonly failed: readonly { readonly proposal: Proposal; readonly project: string; readonly build: Build }[];
    // Projects whose last dream failed, until a dream about them works
    readonly failedDreams: readonly { readonly projectId: number; readonly project: string; readonly error: string | null; readonly at: string }[];
    readonly urgent: readonly { readonly proposal: Proposal; readonly project: string }[];
    // What he came back with since you last said Done: the ideas of each dream (decided or
    // not) and each finished build
    readonly results: {
        readonly dreams: readonly { readonly runId: number; readonly projectId: number; readonly project: string; readonly finishedAt: string; readonly proposals: readonly Proposal[] }[];
        readonly builds: readonly { readonly build: Build; readonly project: string; readonly title: string }[];
    };
    readonly button: { readonly action: WorkKind | "stop"; readonly count: number; readonly disabled: string | null };
    // A paused build being put away, then "it's yours" for a while
    readonly handBack: HandBack | null;
    // Builds you paused, waiting for the time you needed to be over
    readonly parked: readonly { readonly buildId: number; readonly proposalId: number; readonly projectId: number; readonly project: string; readonly title: string; readonly hold: Hold }[];
    // Old uncommitted changes he asks you about
    readonly oldChanges: readonly OldChanges[];
    // Your changes set aside by a build, until you say put back or keep aside
    readonly stashes: readonly StashView[];
    // The when line offers the intro to working on his own: never set up, not put off lately
    readonly intro: boolean;
    // Your plan's windows as dario last read them, with the limits he holds to now
    readonly usage: (UsageView & { readonly limits: { readonly fiveHour: number; readonly week: number } }) | null;
    // Changes waiting for your review, oldest first; `held`: Go'd ideas in that project waiting behind it
    readonly reviews: readonly ReviewWaiting[];
}

/** A change waiting for your review, and what waits behind it */
export interface ReviewWaiting {
    readonly id: number;
    readonly projectId: number;
    readonly project: string;
    readonly title: string;
    readonly state: "waiting" | "merging";
    readonly createdAt: string;
    readonly held: number;
}

// How long "lairner is yours" stays: on the Now page, and in the widget before it goes
const HAND_BACK_SHOWN_MS = 10 * 60_000;
const HAND_BACK_WIDGET_MS = 8_000;

// Checking a repo spawns git; the Now page asks every second while Timothy works
const CHECK_TTL_MS = 15_000;
const CHANGE_TTL_MS = 60_000;
const SEEN_KEY = "now.seenAt";
// Results older than this aren't news anymore, even if you never said Done
const RESULTS_FOR_MS = 3 * 86_400_000;
// An ISO time, or UNTIL_RESUME
const PAUSE_KEY = "work.pausedUntil";
const UNTIL_RESUME = "resume";

export class WorkService {
    private session: Session | null = null;
    private running: Promise<void> | null = null;
    private readonly checked = new Map<number, { readonly at: number; readonly reason: string | null }>();
    private readonly changes = new Map<number, { readonly at: number; readonly value: string | null }>();
    /** When he works next on his own; the scheduler puts itself here */
    schedule: ((at: Date) => Next) | null = null;
    /** Called when a session ends or an answer changes what may be built; the scheduler looks again at once, so `next` isn't left saying what it said before */
    relook: (() => Promise<void>) | null = null;
    /** dario's usage windows, for the Now page */
    usage: UsageService | null = null;
    /** Ye, for the dreamer's tries of the app */
    runYe: YeRunner | null = null;

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly freeze: FreezeService,
        private readonly builds: BuildService,
        // Holds the Mac awake while a session runs; returns the release
        private readonly keepAwake: () => () => void = () => () => {},
        private readonly aside: Aside | null = null,
    ) {}

    /**
     * Go'd proposals in projects that are on, waiting for a build: paused builds first (oldest
     * pause first), then ones you sent back, then oldest Go first. One change at a time per
     * project: while a change there waits for your review, nothing there is in the queue, and
     * one you sent back goes before the rest of its project.
     */
    queue(): Proposal[] {
        const { queue, holds } = this.lined();
        return queue.filter((p) => holds(p) === null);
    }

    /** The queue as it would be without reviews, and what holds each item back (a review waiting, or one sent back going first) */
    private lined(): { readonly queue: Proposal[]; readonly holds: (p: Proposal) => number | null } {
        const latest = new Map(this.store.latestBuilds().map((b) => [b.proposalId, b]));
        const go = this.goInProjectsOn();
        const open = this.store.reviews(["waiting", "merging", "changed"]);
        const sentBack = new Set(open.filter((r) => r.state === "changed").map((r) => r.proposalId));
        const pausedAt = (p: Proposal) => latest.get(p.id)!.finishedAt ?? "";
        const parked = go.filter((p) => latest.get(p.id)?.status === "paused").sort((a, b) => pausedAt(a).localeCompare(pausedAt(b)));
        // Sent back and its rework not begun yet: its latest build is still the one you reviewed
        const changed = go.filter((p) => sentBack.has(p.id) && latest.get(p.id)?.status === "done");
        const waiting = go
            .filter((p) => {
                const b = latest.get(p.id);
                return !b || (b.status === "failed" && b.requeued);
            })
            .sort((a, b) => (a.decidedAt ?? "").localeCompare(b.decidedAt ?? "") || a.id - b.id);
        const holds = (p: Proposal): number | null => {
            const review = open.find((r) => r.projectId === p.projectId && r.state !== "changed");
            if (review) return review.id;
            return open.find((r) => r.projectId === p.projectId && r.state === "changed" && r.proposalId !== p.id)?.id ?? null;
        };
        return { queue: [...parked, ...changed, ...waiting], holds };
    }

    /** Changes waiting for your review, each with how many Go'd ideas in its project wait behind it */
    reviewsWaiting(): ReviewWaiting[] {
        const { queue, holds } = this.lined();
        const off = this.store.offProjects();
        return this.store
            .reviews(["waiting", "merging"])
            .map((r) => ({
                id: r.id,
                projectId: r.projectId,
                project: this.store.getProject(r.projectId)?.name ?? "",
                title: this.store.getProposal(r.proposalId)?.title ?? "",
                state: r.state as "waiting" | "merging",
                createdAt: r.createdAt,
                held: off.has(r.projectId) ? 0 : queue.filter((p) => holds(p) === r.id).length,
            }));
    }

    private goInProjectsOn(): Proposal[] {
        const off = this.store.offProjects();
        return this.store.proposalsWithStatus(["go"]).filter((p) => !off.has(p.projectId));
    }

    /** Paused builds in projects that are on, each with how long you need its project */
    parked(): Build[] {
        const go = new Set(this.goInProjectsOn().map((p) => p.id));
        return this.store.latestBuilds().filter((b) => b.status === "paused" && go.has(b.proposalId));
    }

    /** Projects Timothy can dream about (on, with folders), the one dreamt about longest ago first */
    dreamable(): Project[] {
        const last = (p: Project) => this.store.dreamRuns(p.id, 1)[0]?.startedAt ?? "";
        return this.store
            .listProjects()
            .filter((p) => !p.off && p.codeFolders.length + p.docFolders.length > 0)
            .map((p) => ({ p, at: last(p) }))
            .sort((a, b) => a.at.localeCompare(b.at))
            .map(({ p }) => p);
    }

    /** Builds the queue, or dreams about every project (or only `projectId`); `auto` when Timothy starts it himself */
    async start(kind: WorkKind, projectId?: number, auto?: AutoStart): Promise<void> {
        if (this.session) throw new WorkError("Timothy is already working.", "busy");
        const named = projectId === undefined ? null : this.store.getProject(projectId);
        if (named?.off) throw new WorkError(`${named.name} is switched off. Turn it on to let Timothy work there.`, "off");
        const duringFreeze = kind === "dream" && projectId !== undefined && !auto;
        if (this.store.openFreeze() && !duringFreeze) throw new WorkError("Close the freeze first.", "freeze_open");
        const mine = (id: number) => (projectId === undefined || id === projectId) && (!auto || auto.projects.includes(id));
        if (kind === "work" && !(await this.runnable()).some((p) => mine(p.projectId))) throw new WorkError("Nothing is ready to build.", "nothing_to_do");
        const dreams = this.dreamable().filter((p) => mine(p.id));
        if (kind === "dream" && dreams.length === 0) throw new WorkError("There's no folder to read.", "nothing_to_do");
        // Checked again for real when its turn comes
        this.checked.clear();

        const session: Session = { kind, stopping: false, duringFreeze, tried: new Set(), skip: new Set(), auto: auto ?? null };
        this.session = session;
        const release = this.keepAwake();
        this.running = (kind === "work" ? this.work(session, mine) : this.dream(session, dreams))
            .catch((e: Error) => console.error(`Work session failed: ${e.message}`))
            .finally(() => {
                release();
                this.session = null;
                this.running = null;
                void this.relook?.();
            });
    }

    /** The running session, if any */
    current(): { readonly kind: WorkKind; readonly stopping: boolean; readonly auto: boolean } | null {
        const s = this.session;
        return s ? { kind: s.kind, stopping: s.stopping, auto: s.auto !== null } : null;
    }

    /** Lets the current build or dream finish, then ends the session */
    stop(): void {
        if (this.session) this.session.stopping = true;
    }

    /**
     * Pause work: a build stops, Ye puts its work away, and it's parked until the time you
     * need is over; the session goes on elsewhere. A dream just stops like Stop (they're short).
     */
    pauseWork(need: Need, at = new Date()): void {
        const build = this.store.runningBuild();
        if (build) {
            // Already being put away: nothing more to do
            if (this.builds.pause(holdFor(need, at))) this.session?.skip.add(build.projectId);
            return;
        }
        if (!this.session) throw new WorkError("Timothy isn't working.", "nothing_to_do");
        this.stop();
    }

    /**
     * The project's switch. Off, he leaves it alone: a build there is put away like Pause work,
     * with no hold (it goes on once the project is on again), and a dream about it stops.
     */
    async switchProject(projectId: number, on: boolean): Promise<void> {
        this.store.setProjectOff(projectId, !on);
        if (!on) {
            const build = this.store.runningBuild();
            if (build?.projectId === projectId && this.builds.pause({ until: null, done: false })) this.session?.skip.add(projectId);
            stopDream(projectId);
        }
        await this.relook?.();
    }

    private handBack(at: Date, shownMs: number): HandBack | null {
        const hb = this.builds.handBack;
        return hb && (hb.phase === "putting_back" || at.getTime() - Date.parse(hb.at) < shownMs) ? hb : null;
    }

    /** For the menu bar item and the widget: whether he works, and his few words on it */
    presence(at = new Date()): Presence {
        const widget = this.config.effective().widget.enabled;
        const name = (id: number) => this.store.getProject(id)?.name ?? "";
        const hb = this.handBack(at, HAND_BACK_WIDGET_MS);
        const build = this.store.runningBuild();
        const dreams = this.store.runningDreams();
        const s = this.session;
        if (hb?.phase === "putting_back") return { working: true, line: `Putting ${hb.project} back…`, pause: null, widget };
        if (build) return { working: true, line: `Working on ${name(build.projectId)}`, pause: "build", widget };
        if (dreams.length) {
            const names = dreams.map((d) => name(d.projectId));
            return { working: true, line: `Dreaming about ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}`, pause: s && !s.stopping ? "dream" : null, widget };
        }
        if (hb) return { working: true, line: `${hb.project} is yours.`, pause: null, widget };
        if (s) return { working: true, line: "Getting ready", pause: null, widget };
        return { working: false, line: null, pause: null, widget };
    }

    /**
     * Nothing starts on its own until `until` (null: until you resume). A running session
     * ends as with Stop. The buttons still start work: pressing one is you deciding.
     */
    pause(until: Date | null): void {
        this.store.setState(PAUSE_KEY, until ? until.toISOString() : UNTIL_RESUME);
        this.stop();
    }

    resume(): void {
        this.store.setState(PAUSE_KEY, null);
    }

    /** The pause in force at `at`, if any; one whose time passed is over by itself */
    pausedUntil(at = new Date()): { readonly until: string | null } | null {
        const value = this.store.getState(PAUSE_KEY);
        if (value === UNTIL_RESUME) return { until: null };
        return value && value > at.toISOString() ? { until: value } : null;
    }

    /** Whether automatic starts are held back at `at` */
    paused(at = new Date()): boolean {
        return this.pausedUntil(at) !== null;
    }

    /** For tests: wait until the session is over */
    settled(): Promise<void> {
        return this.running ?? Promise.resolve();
    }

    private goOn(s: Session): boolean {
        return !s.stopping && (s.duringFreeze || !this.store.openFreeze());
    }

    /** Whether an automatic session's next build or dream may start; it may have ended meanwhile */
    private async pass(s: Session, projectId: number): Promise<"go" | "skip" | "end"> {
        const verdict = s.auto ? await s.auto.gate(projectId) : "go";
        return verdict === "go" && !this.goOn(s) ? "end" : verdict;
    }

    private async work(s: Session, mine: (projectId: number) => boolean): Promise<void> {
        while (this.goOn(s)) {
            const next = this.queue().find((p) => !s.tried.has(p.id) && !s.skip.has(p.projectId) && mine(p.projectId));
            if (!next) return;
            s.tried.add(next.id);
            const verdict = await this.pass(s, next.projectId);
            if (verdict === "end") return;
            if (verdict === "skip") continue;
            try {
                // The scheduler judges recent work itself, so no quiet time on top
                await this.builds.start(next.id, { manual: true, auto: s.auto !== null });
            } catch (e) {
                // Blocked (a dirty repo, no repo…): skipped, it shows on the Now page
                if (e instanceof BuildError) continue;
                throw e;
            }
            await this.builds.settled();
        }
    }

    private async dream(s: Session, projects: readonly Project[]): Promise<void> {
        for (const project of projects) {
            if (!this.goOn(s)) return;
            const verdict = await this.pass(s, project.id);
            if (verdict === "end") return;
            if (verdict === "skip") continue;
            try {
                startDream(project.id, { store: this.store, config: this.config, runYe: this.runYe }, s.auto !== null);
            } catch (e) {
                // Already dreaming (started on its page) or its folders are gone
                if (e instanceof DreamError) continue;
                throw e;
            }
            await dreamSettled(project.id);
        }
    }

    /** Something changed what may be built (an answer about old changes): check again */
    async recheck(): Promise<void> {
        this.checked.clear();
        await this.relook?.();
    }

    /** Why a queued proposal can't be built now, or null; cached briefly */
    async blocked(proposalId: number): Promise<string | null> {
        const hit = this.checked.get(proposalId);
        if (hit && Date.now() - hit.at < CHECK_TTL_MS) return hit.reason;
        const reason = await this.builds.check(proposalId);
        this.checked.set(proposalId, { at: Date.now(), reason });
        return reason;
    }

    private async lastChange(p: Project): Promise<string | null> {
        const hit = this.changes.get(p.id);
        if (hit && Date.now() - hit.at < CHANGE_TTL_MS) return hit.value;
        const roots = (await Promise.all(p.codeFolders.map(repoRoot))).filter((r): r is string => r !== null);
        const seconds = Math.max(0, ...(await Promise.all([...new Set(roots)].map(lastActivity))));
        const value = seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
        this.changes.set(p.id, { at: Date.now(), value });
        return value;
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
            ? {
                  kind: "building",
                  projectId: build.projectId,
                  project: name(build.projectId),
                  title: this.store.getProposal(build.proposalId)?.title ?? "",
                  since: build.startedAt,
                  branch: build.branch,
              }
            : dreams.length
              ? { kind: "dreaming", projectIds: dreams.map((d) => d.projectId), projects: dreams.map((d) => name(d.projectId)), since: dreams[0]!.startedAt }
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
            // A rework that failed puts its review back in front of you instead
            .filter((b) => b.status === "failed" && !b.requeued && b.reviewId === null && go.has(b.proposalId))
            .map((b) => ({ proposal: go.get(b.proposalId)!, project: name(b.projectId), build: b }));
        const urgent = this.store
            .proposalsWithStatus(["open"])
            .filter((p) => p.urgent)
            .map((p) => ({ proposal: p, project: name(p.projectId) }));

        const seenAt = this.store.getState(SEEN_KEY);
        const window = new Date(at.getTime() - RESULTS_FOR_MS).toISOString();
        const since = seenAt && seenAt > window ? seenAt : window;
        const results: Now["results"] = {
            dreams: this.store
                .dreamRunsDoneSince(since)
                .map((r) => ({ runId: r.id, projectId: r.projectId, project: name(r.projectId), finishedAt: r.finishedAt!, proposals: this.store.proposalsOfRun(r.id) }))
                .filter((d) => d.proposals.length > 0),
            builds: this.store.buildsDoneSince(since).map((b) => ({ build: b, project: name(b.projectId), title: this.store.getProposal(b.proposalId)?.title ?? "" })),
        };

        const dreamable = this.dreamable();
        const failedDreams = dreamable.flatMap((p) => {
            const last = this.store.dreamRuns(p.id, 1)[0];
            return last?.status === "failed" ? [{ projectId: p.id, project: p.name, error: last.error, at: last.finishedAt ?? last.startedAt }] : [];
        });
        const others = this.store.listProjects().filter((p) => !dreamable.some((d) => d.id === p.id));
        const projects: ProjectFacts[] = await Promise.all(
            [...dreamable, ...others].map(async (p) => {
                const worked = [this.store.dreamRuns(p.id, 1)[0]?.startedAt, this.store.builds(p.id, 1)[0]?.startedAt].filter((t): t is string => !!t).sort();
                return {
                    id: p.id,
                    name: p.name,
                    dreamable: dreamable.includes(p),
                    off: p.off,
                    lastWorkAt: worked.at(-1) ?? null,
                    lastChangeAt: await this.lastChange(p),
                };
            }),
        );
        const keys = build ? [trailKey("build", build.id)] : dreams.map((d) => trailKey("dream", d.id));
        const trail = recentSteps(keys);
        const tally = tallyOf(keys);

        const pause = this.pausedUntil(at);
        const next: Next = this.schedule ? this.schedule(at) : pause ? { kind: "paused", until: pause.until } : { kind: "manual" };
        const s = this.session;
        const button: Now["button"] = s
            ? { action: "stop", count: 0, disabled: s.stopping ? "Stops when the current one is done." : null }
            : runnable > 0
              ? { action: "work", count: runnable, disabled: open ? "Close the freeze first." : null }
              : dreamable.length > 0
                ? { action: "dream", count: dreamable.length, disabled: open ? "Close the freeze first." : null }
                : { action: "dream", count: 0, disabled: "Add a project with a code or document folder first." };

        return {
            doing,
            trail,
            tally,
            projects,
            session: this.current(),
            nextFreezeAt: open ? null : this.freeze.nextAt(at).toISOString(),
            next,
            queue,
            failed,
            failedDreams,
            urgent,
            results,
            button,
            handBack: this.handBack(at, HAND_BACK_SHOWN_MS),
            parked: this.parked().map((b) => ({ buildId: b.id, proposalId: b.proposalId, projectId: b.projectId, project: name(b.projectId), title: this.store.getProposal(b.proposalId)?.title ?? "", hold: b.hold })),
            oldChanges: (this.aside?.questions() ?? []).filter((q) => !this.store.getProject(q.projectId)?.off),
            stashes: this.aside ? await this.aside.stashes() : [],
            intro: next.kind === "manual" && introOffered(this.store, this.config, at),
            usage: this.usage ? { ...this.usage.peek(), limits: limitsAt(this.config.effective().usage, at) } : null,
            reviews: this.reviewsWaiting(),
        };
    }

    /** Done: what he came back with so far stops being news */
    seen(at = new Date()): void {
        this.store.setState(SEEN_KEY, at.toISOString());
    }

    /** Try again: a failed build's proposal goes back into the queue */
    retry(buildId: number): void {
        if (!this.store.requeueBuild(buildId)) throw new WorkError("Only a failed build can be tried again.", "nothing_to_do");
        const build = this.store.getBuild(buildId)!;
        this.checked.delete(build.proposalId);
    }
}
