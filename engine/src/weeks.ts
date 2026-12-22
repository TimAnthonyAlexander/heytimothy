// The week, for the presentation: what Timothy dreamt, what you decided, what he built and how
// to try it, what's parked or failed, the tokens, and how the freeze closed. A week ends when a
// weekly freeze closes (the freeze is its closing moment: its ideas are decided there) and the
// next begins; the first one begins with his first dream or build. All of it from the store and
// a look at git, no model call.
import type { Bar, FreezeService } from "./freeze.ts";
import { git } from "./git.ts";
import type { SettingsService } from "./settings.ts";
import type { Build, BuiltBranch, Deck, Freeze, Proposal, ProposalKind, ProposalSize, ProposalStatus, Review, Store } from "./store.ts";
import { weighed } from "./usage.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// Asking git whether a branch was merged is cheap, but the page is opened again and again
const MERGE_TTL_MS = MINUTE;

/** Where a week begins and ends; `end` null: it's still running */
export interface WeekSpan {
    // The id of the freeze that closes it (for the running week: the open freeze's, or the next one's)
    readonly id: number;
    readonly start: string;
    readonly end: string | null;
    // The freeze that closes it, once there is one
    readonly freezeId: number | null;
}

/**
 * The weeks, oldest first, from the freezes (any order) and when he first worked. Each closed
 * freeze ends one; what comes after the last close is the running week, which a freeze that's
 * open now will close. Before he ever worked and with no freeze there are no weeks.
 */
export function weekSpans(freezes: readonly Freeze[], firstWorkAt: string | null): WeekSpan[] {
    const sorted = [...freezes].sort((a, b) => a.openedAt.localeCompare(b.openedAt) || a.id - b.id);
    const spans: WeekSpan[] = [];
    let start = firstWorkAt;
    for (const f of sorted) {
        if (!f.closedAt) continue;
        // A millisecond past the close, so what the bar decided in the closing moment is in the week it closed
        const end = new Date(Date.parse(f.closedAt) + 1).toISOString();
        // Nothing happened before the first close: its week is the freeze itself
        const from = start && start < f.closedAt ? start : f.openedAt;
        spans.push({ id: f.id, start: from, end, freezeId: f.id });
        start = end;
    }
    const open = sorted.find((f) => !f.closedAt) ?? null;
    if (!start && !open) return spans;
    // Freezes are never deleted, so the next one gets the next id
    const nextId = Math.max(0, ...sorted.map((f) => f.id)) + 1;
    spans.push({ id: open?.id ?? nextId, start: start ?? open!.openedAt, end: null, freezeId: open?.id ?? null });
    return spans;
}

/** Ye's summary split at its "How to try it" part: the steps, and the rest; null steps when it has none */
export function tryIt(summary: string | null): { readonly steps: string | null; readonly rest: string } {
    if (!summary) return { steps: null, rest: "" };
    const lines = summary.split("\n");
    // A heading (#), a bold line, or a line ending in a colon (or with the steps after it): "How to try it", "Try it", "To try it"
    const heading = /^\s{0,3}(#{1,6}\s+)?(\*\*|__)?\s*(?:how to try(?: it| this| it out)?|to try it|try it(?: out)?)\s*(?:\2)?\s*(:)?\s*(?:\2)?\s*(.*)$/i;
    for (let i = 0; i < lines.length; i++) {
        const m = lines[i]!.match(heading);
        if (!m) continue;
        const [, hashes, bold, colon, inline] = m;
        const marked = !!hashes || !!bold || !!colon;
        if (!marked && inline!.trim()) continue;
        if (!marked && !/^\s*how to try/i.test(lines[i]!)) continue;
        const level = hashes ? hashes.trim().length : 7;
        let j = i + 1;
        for (; j < lines.length; j++) {
            const h = lines[j]!.match(/^\s{0,3}(#{1,6})\s/);
            if (h && h[1]!.length <= level) break;
            // A bold line of its own is a heading too
            if (/^\s*(\*\*|__)[^*_]+(\*\*|__)\s*:?\s*$/.test(lines[j]!) && j > i + 1) break;
        }
        const steps = [inline!.replace(/^(\*\*|__)\s*/, "").trim(), ...lines.slice(i + 1, j)].join("\n").trim();
        if (!steps) continue;
        const rest = [...lines.slice(0, i), ...lines.slice(j)].join("\n").replace(/\n{3,}/g, "\n\n").trim();
        return { steps, rest };
    }
    return { steps: null, rest: summary.trim() };
}

export type MergeState = "merged" | "waiting" | "gone" | "unknown";

/** Whether a branch is in the branch it was built from; "gone": it isn't there anymore */
export type MergeCheck = (b: BuiltBranch) => Promise<MergeState>;

const mergeCache = new Map<string, { readonly at: number; readonly state: MergeState }>();

export const gitMerged: MergeCheck = async (b) => {
    const key = `${b.repo}\0${b.branch}\0${b.base}`;
    const hit = mergeCache.get(key);
    if (hit && Date.now() - hit.at < MERGE_TTL_MS) return hit.state;
    const has = async (branch: string) => (await git(b.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], 10_000).catch(() => ({ code: 128 }))).code;
    let state: MergeState;
    const own = await has(b.branch);
    if (own === 1) state = "gone";
    else if (own !== 0 || (await has(b.base)) !== 0) state = "unknown";
    else {
        const r = await git(b.repo, ["merge-base", "--is-ancestor", `refs/heads/${b.branch}`, `refs/heads/${b.base}`], 10_000).catch(() => ({ code: 128 }));
        state = r.code === 0 ? "merged" : r.code === 1 ? "waiting" : "unknown";
    }
    mergeCache.set(key, { at: Date.now(), state });
    return state;
};

/** A build's branches together: merged when all are, waiting while any is */
async function buildMerge(b: Build, check: MergeCheck): Promise<MergeState | null> {
    if (b.status !== "done" || b.branches.length === 0) return null;
    const states = await Promise.all(b.branches.map(check));
    if (states.includes("waiting")) return "waiting";
    if (states.every((s) => s === "merged")) return "merged";
    if (states.every((s) => s === "gone")) return "gone";
    return states.includes("merged") ? "merged" : "unknown";
}

export interface WeekIdea {
    readonly id: number;
    readonly title: string;
    readonly kind: ProposalKind;
    readonly size: ProposalSize;
    readonly status: ProposalStatus;
    readonly decidedBy: "you" | "bar" | null;
}

export interface WeekBuild {
    readonly buildId: number;
    readonly proposalId: number;
    readonly title: string;
    readonly status: Build["status"];
    readonly branch: string;
    readonly commits: number;
    // Ye's summary without its "How to try it" part, and that part
    readonly summary: string;
    readonly tryIt: string | null;
    // Done builds only: whether you merged it
    readonly merge: MergeState | null;
    // Done builds only: where its review stands
    readonly review: Review["state"] | null;
    readonly problems: readonly string[];
    readonly error: string | null;
    readonly auto: boolean;
    readonly startedAt: string;
    readonly finishedAt: string | null;
    readonly hold: Build["hold"] | null;
}

export interface WeekProject {
    readonly projectId: number;
    readonly name: string;
    readonly off: boolean;
    readonly bar: Bar;
    // Ideas he dreamt this week, with what you decided (as it stands now)
    readonly ideas: readonly WeekIdea[];
    // Each idea's last build of the week: done, running, parked or failed
    readonly builds: readonly WeekBuild[];
    readonly dreams: number;
    readonly failedDreams: readonly { readonly at: string; readonly error: string | null }[];
    // Ideas the bar let through at the week's freeze
    readonly wentAhead: readonly { readonly id: number; readonly title: string }[];
    // Weighted like the budget (prompt-cache reads a tenth): his own, and yours
    readonly tokens: { readonly auto: number; readonly yours: number };
}

export interface WeekTotals {
    readonly ideas: number;
    readonly go: number;
    // Of those, the ones you said Go to (the rest went ahead on the bar)
    readonly goYou: number;
    readonly deferred: number;
    readonly vetoed: number;
    readonly open: number;
    // Builds that finished with commits
    readonly built: number;
    // Of those, builds of ideas dreamt this week
    readonly builtFromWeek: number;
    readonly waiting: number;
    readonly merged: number;
    readonly parked: number;
    readonly failed: number;
    readonly failedDreams: number;
    readonly tokens: { readonly auto: number; readonly yours: number };
}

export interface Week extends WeekSpan {
    readonly current: boolean;
    // The running week: when its freeze closes (open) or opens (coming)
    readonly closesAt: string | null;
    readonly opensAt: string | null;
    readonly previous: number | null;
    readonly next: number | null;
    readonly totals: WeekTotals;
    // Projects with something this week: those he built in first, then those with ideas, by name
    readonly projects: readonly WeekProject[];
    // The others, by name: nothing happened there
    readonly quiet: readonly string[];
    // Changes you answered in the week: approved (merged), declined, sent back
    readonly reviews: readonly WeekReview[];
    // The freeze that closes the week, and how: what you decided in it and what went ahead on the bar
    readonly freeze: {
        readonly openedAt: string;
        readonly closesAt: string;
        readonly closedAt: string | null;
        readonly closedBy: "you" | "auto" | null;
        readonly go: number;
        readonly deferred: number;
        readonly vetoed: number;
        readonly wentAhead: number;
    } | null;
}

export interface WeekListItem {
    readonly id: number;
    readonly start: string;
    readonly end: string | null;
    readonly current: boolean;
    // Ideas dreamt and builds ended in it
    readonly ideas: number;
    readonly builds: number;
    // What was approved (merged) in it, from the review records; and how many were declined or sent back
    readonly approved: readonly WeekReview[];
    readonly declined: number;
    readonly sentBack: number;
    // Its presentation (GET /weeks/<id>/deck), once one was made or is being made
    readonly deck: Pick<Deck, "state" | "madeAt" | "slides" | "note"> | null;
}

/** A change answered in a week */
export interface WeekReview {
    readonly reviewId: number;
    readonly proposalId: number;
    readonly projectId: number;
    readonly project: string;
    readonly title: string;
    readonly state: "approved" | "declined" | "changed" | "reworked";
    // you, auto (after the hours you set), outside (merged or deleted by you outside the app)
    readonly by: "you" | "auto" | "outside" | null;
    readonly at: string;
}

/** The presentation page: the weeks, newest first, and the rough agenda of the coming freeze */
export interface Presentation {
    readonly weeks: readonly WeekListItem[];
    readonly agenda: {
        // The freeze that's open (until when), or when the next one opens
        readonly freeze: { readonly open: boolean; readonly at: string };
        // Ideas waiting for your decision, per project
        readonly ideas: readonly { readonly projectId: number; readonly project: string; readonly open: number; readonly deferred: number }[];
        // Changes waiting for your review
        readonly reviews: readonly { readonly id: number; readonly projectId: number; readonly project: string; readonly title: string }[];
    };
}

/** Reviews answered in a span, as a week tells them (a sent-back change counts once, when you sent it back) */
function weekReviews(store: Store, start: string, end: string | null): WeekReview[] {
    const names = new Map(store.listProjects().map((p) => [p.id, p.name]));
    return store.reviewsDecidedBetween(start, end).map((r) => ({
        reviewId: r.id,
        proposalId: r.proposalId,
        projectId: r.projectId,
        project: names.get(r.projectId) ?? "",
        title: store.getProposal(r.proposalId)?.title ?? "",
        state: r.state as WeekReview["state"],
        by: r.decidedBy,
        at: r.decidedAt!,
    }));
}

export interface WeekDeps {
    readonly store: Store;
    readonly config: SettingsService;
    readonly freeze: FreezeService;
}

const spansOf = (store: Store) => weekSpans(store.freezesInOrder(), store.firstWorkAt());

const deckOf = (store: Store, weekId: number): WeekListItem["deck"] => {
    const d = store.getDeck(weekId);
    return d && { state: d.state, madeAt: d.madeAt, slides: d.slides, note: d.note };
};

/** Every week, newest first, with how much happened in it */
export function listWeeks(store: Store): WeekListItem[] {
    return spansOf(store)
        .map((s) => {
            const reviews = weekReviews(store, s.start, s.end);
            return {
                id: s.id,
                start: s.start,
                end: s.end,
                current: s.end === null,
                ideas: store.proposalsCreatedBetween(s.start, s.end).length,
                builds: store.buildsBetween(s.start, s.end).length,
                approved: reviews.filter((r) => r.state === "approved"),
                declined: reviews.filter((r) => r.state === "declined").length,
                // A change sent back is "reworked" once its rework is done
                sentBack: reviews.filter((r) => r.state === "changed" || r.state === "reworked").length,
                deck: deckOf(store, s.id),
            };
        })
        .reverse();
}

/** What the Presentation page shows: past weeks with what was merged, and what the coming freeze holds */
export function presentation(deps: WeekDeps, at = new Date()): Presentation {
    const { store, freeze } = deps;
    const open = store.openFreeze();
    const waiting = store.proposalsWithStatus(["open", "deferred"]);
    const off = store.offProjects();
    return {
        weeks: listWeeks(store),
        agenda: {
            freeze: open ? { open: true, at: open.closesAt } : { open: false, at: freeze.nextAt(at).toISOString() },
            ideas: store
                .listProjects()
                .filter((p) => !off.has(p.id))
                .map((p) => ({
                    projectId: p.id,
                    project: p.name,
                    open: waiting.filter((x) => x.projectId === p.id && x.status === "open").length,
                    deferred: waiting.filter((x) => x.projectId === p.id && x.status === "deferred").length,
                }))
                .filter((x) => x.open + x.deferred > 0),
            reviews: store.reviews(["waiting", "merging"]).map((r) => ({
                id: r.id,
                projectId: r.projectId,
                project: store.getProject(r.projectId)?.name ?? "",
                title: store.getProposal(r.proposalId)?.title ?? "",
            })),
        },
    };
}

/** One week in full; `id` "current" is the running one. Null for a week that doesn't exist */
export async function week(deps: WeekDeps, id: number | "current", at = new Date(), check: MergeCheck = gitMerged): Promise<Week | null> {
    const { store, config } = deps;
    const spans = spansOf(store);
    let i = id === "current" ? spans.length - 1 : spans.findIndex((s) => s.id === id);
    let span = spans[i];
    if (!span) {
        if (id !== "current") return null;
        // Nothing yet at all: an empty running week from now
        span = { id: 1, start: at.toISOString(), end: null, freezeId: null };
        i = 0;
    }
    const { start, end } = span;

    const projects = store.listProjects();
    const ideas = store.proposalsCreatedBetween(start, end);
    const weekIdeas = new Set(ideas.map((p) => p.id));
    // Each idea's last build in the week
    const lastBuild = new Map<number, Build>();
    for (const b of store.buildsBetween(start, end)) lastBuild.set(b.proposalId, b);
    const dreams = store.dreamRunsBetween(start, end);
    const wentAhead = store.proposalsDecidedBetween(start, end).filter((p) => p.decidedBy === "bar" && p.status === "go");
    const tokens = new Map<number, { auto: number; yours: number }>();
    for (const t of store.tokensSince(start, end ?? undefined)) {
        const e = tokens.get(t.projectId) ?? { auto: 0, yours: 0 };
        if (t.auto) e.auto += weighed(t);
        else e.yours += weighed(t);
        tokens.set(t.projectId, e);
    }

    const titleOf = (proposalId: number) => store.getProposal(proposalId)?.title ?? "";
    const builds = await Promise.all(
        [...lastBuild.values()].map(async (b): Promise<WeekBuild> => {
            const { steps, rest } = tryIt(b.summary);
            return {
                buildId: b.id,
                proposalId: b.proposalId,
                title: titleOf(b.proposalId),
                status: b.status,
                branch: b.branches[0]?.branch ?? b.branch,
                commits: b.branches.reduce((n, x) => n + x.commits, 0),
                summary: rest,
                tryIt: steps,
                merge: await buildMerge(b, check),
                review: store.reviewOfBuild(b.id)?.state ?? null,
                problems: b.problems,
                error: b.error,
                auto: !!b.auto,
                startedAt: b.startedAt,
                finishedAt: b.finishedAt,
                hold: b.status === "paused" ? b.hold : null,
            };
        }),
    );

    const idea = (p: Proposal): WeekIdea => ({ id: p.id, title: p.title, kind: p.kind, size: p.size, status: p.status, decidedBy: p.decidedBy });
    const perProject: WeekProject[] = projects.map((p) => {
        const failed = dreams.filter((d) => d.projectId === p.id && d.status === "failed");
        return {
            projectId: p.id,
            name: p.name,
            off: p.off,
            bar: config.effective(p.id).freeze.bar as Bar,
            ideas: ideas.filter((x) => x.projectId === p.id).map(idea),
            builds: builds.filter((b) => lastBuild.get(b.proposalId)!.projectId === p.id),
            dreams: dreams.filter((d) => d.projectId === p.id && d.status === "done").length,
            failedDreams: failed.map((d) => ({ at: d.finishedAt ?? d.startedAt, error: d.error })),
            wentAhead: wentAhead.filter((x) => x.projectId === p.id).map((x) => ({ id: x.id, title: x.title })),
            tokens: tokens.get(p.id) ?? { auto: 0, yours: 0 },
        };
    });
    const busy = (p: WeekProject) => p.ideas.length + p.builds.length + p.failedDreams.length + p.wentAhead.length > 0;

    const done = builds.filter((b) => b.status === "done");
    const sum = (f: (t: { auto: number; yours: number }) => number) => [...tokens.values()].reduce((n, t) => n + f(t), 0);
    const totals: WeekTotals = {
        ideas: ideas.length,
        go: ideas.filter((p) => p.status === "go").length,
        goYou: ideas.filter((p) => p.status === "go" && p.decidedBy === "you").length,
        deferred: ideas.filter((p) => p.status === "deferred").length,
        vetoed: ideas.filter((p) => p.status === "vetoed").length,
        open: ideas.filter((p) => p.status === "open").length,
        built: done.length,
        builtFromWeek: done.filter((b) => weekIdeas.has(b.proposalId)).length,
        waiting: done.filter((b) => b.merge === "waiting").length,
        merged: done.filter((b) => b.merge === "merged").length,
        parked: builds.filter((b) => b.status === "paused").length,
        failed: builds.filter((b) => b.status === "failed").length,
        failedDreams: perProject.reduce((n, p) => n + p.failedDreams.length, 0),
        tokens: { auto: sum((t) => t.auto), yours: sum((t) => t.yours) },
    };

    const f = span.freezeId === null ? null : (store.freezesInOrder().find((x) => x.id === span.freezeId) ?? null);
    const inFreeze = f ? store.proposalsDecidedBetween(f.openedAt, f.closedAt ? new Date(Date.parse(f.closedAt) + 1).toISOString() : null).filter((p) => p.decidedBy === "you") : [];
    const current = end === null;
    const opensAt = current && !f ? deps.freeze.nextAt(at).toISOString() : null;
    return {
        ...span,
        current,
        closesAt: current && f ? f.closesAt : opensAt ? new Date(Date.parse(opensAt) + config.effective().freeze.autoCloseHours * HOUR).toISOString() : null,
        opensAt,
        previous: spans[i - 1]?.id ?? null,
        next: spans[i + 1]?.id ?? null,
        totals,
        // What he built first, then where he had ideas, then the rest (a failed dream), each by name
        projects: perProject.filter(busy).sort((a, b) => Number(b.builds.length > 0) - Number(a.builds.length > 0) || Number(b.ideas.length > 0) - Number(a.ideas.length > 0)),
        quiet: perProject.filter((p) => !busy(p)).map((p) => p.name),
        reviews: weekReviews(store, start, end),
        freeze: f && {
            openedAt: f.openedAt,
            closesAt: f.closesAt,
            closedAt: f.closedAt,
            closedBy: f.closedBy,
            go: inFreeze.filter((p) => p.status === "go").length,
            deferred: inFreeze.filter((p) => p.status === "deferred").length,
            vetoed: inFreeze.filter((p) => p.status === "vetoed").length,
            wentAhead: wentAhead.length,
        },
    };
}
