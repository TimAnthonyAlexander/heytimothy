// What Talk's model may use: read tools that give the harness's knowledge in small plain JSON,
// and action tools that go through the same services as the app's buttons, so the same rules
// and refusals apply. Each action leaves a line for the chat, and what undoes it where
// anything does.
import { basename } from "node:path";
import type { Aside } from "./aside.ts";
import type { Decision, FreezeService } from "./freeze.ts";
import { workHabits } from "./habits.ts";
import { currentSchedule, DAYS, MODES, proposal, scheduleWords, type Schedule, type SettingChange } from "./intro.ts";
import { rework } from "./roles/reviser.ts";
import type { Tool } from "./roles/runner.ts";
import { sectionTitle, type SettingValue } from "./config/registry.ts";
import type { SettingsService } from "./settings.ts";
import type { NewProposal, Project, Proposal, ProposalStatus, Store } from "./store.ts";
import type { Summaries } from "./summaries.ts";
import { usageReport, type UsageView } from "./usage.ts";
import type { ReviewService } from "./reviews.ts";
import { listWeeks, week } from "./weeks.ts";
import { NEEDS, type Need, type WorkService } from "./work.ts";

export interface TalkDeps {
    readonly config: SettingsService;
    readonly store: Store;
    readonly freeze: FreezeService;
    readonly work: WorkService;
    readonly aside: Aside;
    readonly summaries: Summaries;
    readonly reviews: ReviewService;
}

/** What reverses an action */
export type Undo =
    | { readonly kind: "decide"; readonly proposalId: number; readonly decision: Decision }
    | { readonly kind: "revise"; readonly proposalId: number; readonly proposal: NewProposal }
    // Back to this pause: an ISO time, or null for until you resume
    | { readonly kind: "pause"; readonly until: string | null }
    | { readonly kind: "resume" }
    | { readonly kind: "switch"; readonly projectId: number; readonly on: boolean }
    // A setting back to its earlier value; null: it had none of its own
    | { readonly kind: "setting"; readonly projectId: number | null; readonly path: string; readonly value: SettingValue | null }
    // Several settings back at once, the last changed first
    | { readonly kind: "settings"; readonly changes: readonly SettingChange[] }
    // A review you declined (branch kept) or sent back (rework not begun) waits again
    | { readonly kind: "review"; readonly reviewId: number };

export interface Done {
    readonly text: string;
    readonly undo: Undo | null;
}

export interface TalkCtx {
    readonly deps: TalkDeps;
    readonly at: Date;
    readonly signal?: AbortSignal;
    // What he did this turn, in order
    readonly done: Done[];
    // Weeks he proposed this turn; the last one shows under his reply
    readonly proposed: Schedule[];
}

// A tool result never grows past this
const RESULT_MAX = 12_000;
const DIRECTION = "dream.direction";

const clip = (s: string | null, max: number) => (s && s.length > max ? `${s.slice(0, max)}…` : s);
const json = (x: unknown) => clip(JSON.stringify(x), RESULT_MAX)!;

const int = (v: unknown, field: string): number => {
    if (typeof v !== "number" || !Number.isInteger(v)) throw new Error(`${field} must be a whole number.`);
    return v;
};
const optInt = (v: unknown, field: string): number | undefined => (v === undefined || v === null ? undefined : int(v, field));

function projectOf(deps: TalkDeps, id: unknown): Project {
    const project = deps.store.getProject(int(id, "projectId"));
    if (!project) throw new Error(`There's no project ${String(id)}. Look the projects up with list_projects.`);
    return project;
}

function ideaOf(deps: TalkDeps, id: unknown): Proposal {
    const p = deps.store.getProposal(int(id, "ideaId"));
    if (!p) throw new Error(`There's no idea ${String(id)}. Look the ideas up with list_ideas.`);
    return p;
}

const DAY = 86_400_000;

/** How a person says when, as the app does: "today at 9:38 PM", "tomorrow at …", "Thursday at …", "on December 28 at …" */
export function whenSaid(iso: string, at: Date): string {
    const d = new Date(iso);
    const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((midnight(d) - midnight(at)) / DAY);
    const time = `at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
    if (days === 0) return `today ${time}`;
    if (days === 1) return `tomorrow ${time}`;
    if (days > 1 && days < 7) return `${d.toLocaleDateString("en-US", { weekday: "long" })} ${time}`;
    return `on ${d.toLocaleDateString("en-US", { month: "long", day: "numeric" })} ${time}`;
}

export function pauseLine(until: string | null, at: Date): string {
    if (until === null) return "Paused until you resume";
    if (new Date(until).getTime() === new Date(at).setHours(24, 0, 0, 0)) return "Paused for the rest of today";
    return `Paused until ${whenSaid(until, at).replace(/^on /, "")}`;
}

/** The pause choices the app offers, or an ISO time; null: until you resume */
export function pauseUntil(choice: string, at: Date): Date | null {
    const d = new Date(at);
    switch (choice) {
        case "until_resume":
            return null;
        case "rest_of_today":
            d.setHours(24, 0, 0, 0);
            return d;
        case "tomorrow_morning":
            d.setDate(d.getDate() + 1);
            d.setHours(9, 0, 0, 0);
            return d;
        case "monday_morning":
            // On a Monday, next week's
            d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
            d.setHours(9, 0, 0, 0);
            return d;
    }
    const time = new Date(choice);
    if (Number.isNaN(time.getTime())) throw new Error("until must be rest_of_today, tomorrow_morning, monday_morning, until_resume or an ISO time.");
    if (time.getTime() <= at.getTime()) throw new Error("That time has already passed.");
    return time;
}

const lastWorkAt = (store: Store, id: number) =>
    [store.dreamRuns(id, 1)[0]?.startedAt, store.builds(id, 1)[0]?.startedAt].filter((t): t is string => !!t).sort().at(-1) ?? null;

const shownValue = (v: SettingValue) => (typeof v === "boolean" ? (v ? "on" : "off") : typeof v === "string" ? v.replaceAll("_", " ") : String(v));

const STATUSES: readonly ProposalStatus[] = ["open", "deferred", "go", "vetoed"];
const UNDO_DECISION: Record<ProposalStatus, Decision> = { open: "undo", deferred: "defer", go: "go", vetoed: "veto" };

const read = (name: string, description: string, properties: Record<string, unknown>, run: Tool<TalkCtx>["run"]): Tool<TalkCtx> => ({
    name,
    description,
    inputSchema: { type: "object", properties },
    readOnly: true,
    run,
});

const act = (name: string, description: string, properties: Record<string, unknown>, required: string[], run: Tool<TalkCtx>["run"]): Tool<TalkCtx> => ({
    name,
    description,
    inputSchema: { type: "object", properties, required },
    readOnly: false,
    run,
});

/** Records what he did and tells the model in a word */
const did = (ctx: TalkCtx, text: string, undo: Undo | null = null): string => {
    ctx.done.push({ text, undo });
    return json({ done: text });
};

/** What get_work_habits gives: your git habits per project and overall, and working on his own as it is set */
export async function habitsFor(deps: TalkDeps, at: Date): Promise<string> {
    const h = await workHabits(deps.store, deps.store.listProjects(), at);
    const now = currentSchedule(deps.store, deps.config);
    const a = deps.config.effective().auto;
    return json({
        units: "local time; byWeekday is Monday first; byHour is 0 to 23; usualHours.to is exclusive",
        since: h.since,
        yoursOnly: h.yoursOnly,
        commits: h.commits,
        byWeekday: h.byWeekday,
        byHour: h.byHour,
        usualHours: h.usualHours,
        quietHours: h.quietHours,
        projects: h.projects.map((p) => {
            const set = now.projects.find((x) => x.id === p.projectId)!;
            return {
                projectId: p.projectId,
                name: p.name,
                off: set.off,
                mode: set.mode,
                repos: p.repos,
                commits: p.commits,
                ...(p.commits ? { byWeekday: p.byWeekday, byHour: p.byHour, usualHours: p.usualHours } : {}),
                lastCommitAt: p.lastCommitAt,
                quietDays: p.quietDays,
            };
        }),
        workingOnHisOwn: {
            enabled: a.enabled,
            setUp: deps.config.autoSetUp(),
            days: now.days,
            fromHour: now.fromHour,
            toHour: now.toHour,
            daytimeCap: now.daytimeCap,
            batteryStart: a.batteryStart,
            activeHours: a.activeHours,
        },
        pause: deps.work.pausedUntil(at),
    });
}

/** The windows that matter and the limits, compactly; null windows are unknown */
const planUse = (u: UsageView & { readonly limits: { readonly fiveHour: number; readonly week: number } }) => ({
    fiveHour: u.fiveHour,
    week: u.week,
    seat: u.seat,
    limits: { fiveHourPercent: u.limits.fiveHour, weekPercent: u.limits.week },
});

const PROJECT_ID = { type: "integer", description: "The project's id (list_projects)" };
const IDEA_ID = { type: "integer", description: "The idea's id (list_ideas)" };

export const TALK_TOOLS: readonly Tool<TalkCtx>[] = [
    read(
        "get_now",
        "What you're doing now and what waits: the running build or dream and its latest steps, what you came back with lately (the ideas and builds the Now page shows), the queue of Go'd ideas (and why one can't start), changes waiting for the user's review (a project's next build waits for its review), parked and failed builds, failed dreams, when you work next on your own, the pause, the next freeze, old uncommitted changes you ask the user about, changes set aside, and the user's Claude plan (plan: the 5-hour and weekly window used and when each resets, null when unknown, and the limits you hold to; get_usage has more).",
        {},
        async (_, { deps, at }) => {
            const n = await deps.work.now(at);
            return json({
                doing: n.doing,
                session: n.session,
                latestSteps: n.trail.slice(0, 3).map((s) => ({ step: s.text, since: s.at, ...(s.count > 1 ? { times: s.count } : {}) })),
                soFar: n.tally,
                next: n.next,
                pause: deps.work.pausedUntil(at),
                nextFreezeAt: n.nextFreezeAt,
                queue: n.queue.map((q) => ({ ideaId: q.proposal.id, title: q.proposal.title, project: q.project, blocked: q.blocked })),
                parked: n.parked.map((p) => ({ buildId: p.buildId, ideaId: p.proposalId, title: p.title, project: p.project, hold: p.hold })),
                failedBuilds: n.failed.map((f) => ({ buildId: f.build.id, ideaId: f.proposal.id, title: f.proposal.title, project: f.project, error: clip(f.build.error, 300) })),
                failedDreams: n.failedDreams.map((d) => ({ ...d, error: clip(d.error, 300) })),
                urgent: n.urgent.map((u) => ({ ideaId: u.proposal.id, title: u.proposal.title, project: u.project })),
                cameBackWith: {
                    dreams: n.results.dreams.map((d) => ({ project: d.project, finishedAt: d.finishedAt, ideas: d.proposals.map((p) => ({ id: p.id, title: p.title, status: p.status })) })),
                    builds: n.results.builds.map((b) => ({ buildId: b.build.id, ideaId: b.build.proposalId, title: b.title, project: b.project, status: b.build.status })),
                },
                oldChanges: n.oldChanges.map((q) => ({ projectId: q.projectId, project: q.project, since: q.since })),
                setAside: n.stashes.map((s) => ({ stashId: s.id, project: s.project, repo: s.repo, files: s.files.slice(0, 5).map((f) => f.path), fileCount: s.files.length, state: s.state, error: s.error })),
                reviewsWaiting: n.reviews.map((r) => ({ reviewId: r.id, title: r.title, project: r.project, state: r.state, since: r.createdAt, ideasWaitingBehindIt: r.held })),
                plan: n.usage && planUse(n.usage),
            });
        },
    ),
    read(
        "get_usage",
        "The user's Claude plan as dario reads it: how much of the 5-hour and the weekly window is used and when each resets, per seat (dario may pool several accounts and routes itself) and for the seat with the most room; null means unknown (no recent reading). Also the limits you hold to when starting on your own (above them you wait; what the user starts isn't held back), and today's tokens per project: yours on your own (weighted: prompt-cache reads count a tenth), the user's (Change, notes), and the project's daily budget for your own work (null: none). Use it for \"how much do I have left?\".",
        {},
        async (_, { deps, at }) => {
            const r = await usageReport(deps.store, deps.config, deps.work.usage, at);
            return json({
                ...planUse(r),
                seats: r.seats.map((s) => ({ alias: s.alias, lead: s.lead, stale: s.stale, limitReached: s.limitReached, fiveHour: s.fiveHour, week: s.week })),
                today: r.today.filter((t) => t.auto + t.yours > 0 || t.budget !== null),
            });
        },
    ),
    read(
        "list_projects",
        "Every project: id, name, what it is in a sentence (gist), the user's own notes about it (ownerNotes, shortened), whether it's on, how many folders, people, when you last dreamt or built there, its ideas by status, and its direction. get_project gives one in full.",
        {},
        async (_, { deps }) =>
            json(
                deps.store.listProjects().map((p) => {
                    const ideas = deps.store.proposals(p.id);
                    // Asking is when a summary is checked (at most every few minutes)
                    void deps.summaries.check(p.id);
                    const about = deps.summaries.view(p.id);
                    return {
                        id: p.id,
                        name: p.name,
                        gist: about.gist,
                        ...(about.ownerNotes ? { ownerNotes: clip(about.ownerNotes, 300) } : {}),
                        on: !p.off,
                        codeFolders: p.codeFolders.length,
                        docFolders: p.docFolders.length,
                        people: p.people,
                        lastWorkAt: lastWorkAt(deps.store, p.id),
                        ideas: Object.fromEntries(STATUSES.map((s) => [s, ideas.filter((i) => i.status === s).length])),
                        direction: deps.config.effective(p.id).dream.direction || null,
                    };
                }),
            ),
    ),
    read(
        "get_project",
        "One project in full: what it is (a summary written from its notes, README and manifest, and when), the user's own notes about it, its folders, people, whether it's on, its direction and its ideas by status. The user's notes are their own words: where they and the summary disagree, the notes are right.",
        { projectId: PROJECT_ID },
        async (input, { deps }) => {
            const p = projectOf(deps, input.projectId);
            await deps.summaries.check(p.id);
            const about = deps.summaries.view(p.id);
            const ideas = deps.store.proposals(p.id);
            return json({
                id: p.id,
                name: p.name,
                on: !p.off,
                summary: about.summary ?? (about.writing ? "Being written right now; ask again in a minute." : null),
                gist: about.gist,
                summaryWrittenAt: about.writtenAt,
                ownerNotes: about.ownerNotes || null,
                codeFolders: p.codeFolders,
                docFolders: p.docFolders,
                people: p.people,
                lastWorkAt: lastWorkAt(deps.store, p.id),
                ideas: Object.fromEntries(STATUSES.map((s) => [s, ideas.filter((i) => i.status === s).length])),
                direction: deps.config.effective(p.id).dream.direction || null,
            });
        },
    ),
    read(
        "list_ideas",
        "Ideas (proposals), newest first, at most 40: for one project or all, optionally only some statuses. open: not decided; deferred: not this week; go: to be built; vetoed: dropped.",
        { projectId: PROJECT_ID, status: { type: "array", items: { type: "string", enum: STATUSES } } },
        async (input, { deps }) => {
            const projectId = optInt(input.projectId, "projectId");
            if (projectId !== undefined) projectOf(deps, projectId);
            const wanted = Array.isArray(input.status) && input.status.length ? STATUSES.filter((s) => (input.status as unknown[]).includes(s)) : STATUSES;
            const all = projectId !== undefined ? deps.store.proposals(projectId).filter((p) => wanted.includes(p.status)) : deps.store.proposalsWithStatus(wanted).reverse();
            const names = new Map(deps.store.listProjects().map((p) => [p.id, p.name]));
            return json({
                total: all.length,
                ideas: all.slice(0, 40).map((p) => ({
                    id: p.id,
                    project: names.get(p.projectId),
                    title: p.title,
                    kind: p.kind,
                    size: p.size,
                    urgent: p.urgent,
                    status: p.status,
                    decidedBy: p.decidedBy,
                    build: deps.store.latestBuild(p.id)?.status ?? null,
                })),
            });
        },
    ),
    read("get_idea", "One idea in full: what, why, labels, its decision, and its latest build with Ye's summary.", { ideaId: IDEA_ID }, async (input, { deps }) => {
        const p = ideaOf(deps, input.ideaId);
        const b = deps.store.latestBuild(p.id);
        return json({
            ...p,
            project: deps.store.getProject(p.projectId)?.name,
            build: b && { id: b.id, status: b.status, startedAt: b.startedAt, finishedAt: b.finishedAt, branch: b.branch, branches: b.branches, problems: b.problems, error: clip(b.error, 500), summary: clip(b.summary, 2000), hold: b.status === "paused" ? b.hold : undefined },
        });
    }),
    read(
        "list_builds",
        "Recent builds, newest first, for one project or all: status, branches made, problems found afterwards, and a short summary.",
        { projectId: PROJECT_ID, limit: { type: "integer", description: "At most 30; 10 if left out" } },
        async (input, { deps }) => {
            const projectId = optInt(input.projectId, "projectId");
            const limit = Math.min(30, Math.max(1, optInt(input.limit, "limit") ?? 10));
            const projects = projectId !== undefined ? [projectOf(deps, projectId)] : deps.store.listProjects();
            const names = new Map(projects.map((p) => [p.id, p.name]));
            const builds = projects.flatMap((p) => deps.store.builds(p.id, limit)).sort((a, b) => b.id - a.id).slice(0, limit);
            return json(
                builds.map((b) => ({
                    id: b.id,
                    ideaId: b.proposalId,
                    title: deps.store.getProposal(b.proposalId)?.title,
                    project: names.get(b.projectId),
                    status: b.status,
                    auto: b.auto,
                    startedAt: b.startedAt,
                    finishedAt: b.finishedAt,
                    branches: b.branches.map((x) => ({ repo: basename(x.repo), branch: x.branch, commits: x.commits })),
                    problems: b.problems,
                    error: clip(b.error, 300),
                    summary: clip(b.summary, 400),
                })),
            );
        },
    ),
    read(
        "list_dreams",
        "Recent dreams, newest first, for one project or all: status, error, and the ideas each came back with.",
        { projectId: PROJECT_ID, limit: { type: "integer", description: "At most 20; 8 if left out" } },
        async (input, { deps }) => {
            const projectId = optInt(input.projectId, "projectId");
            const limit = Math.min(20, Math.max(1, optInt(input.limit, "limit") ?? 8));
            const projects = projectId !== undefined ? [projectOf(deps, projectId)] : deps.store.listProjects();
            const names = new Map(projects.map((p) => [p.id, p.name]));
            const runs = projects.flatMap((p) => deps.store.dreamRuns(p.id, limit)).sort((a, b) => b.id - a.id).slice(0, limit);
            return json(
                runs.map((r) => ({
                    id: r.id,
                    project: names.get(r.projectId),
                    status: r.status,
                    auto: r.auto,
                    startedAt: r.startedAt,
                    finishedAt: r.finishedAt,
                    error: clip(r.error, 300),
                    ideas: deps.store.proposalsOfRun(r.id).map((p) => ({ id: p.id, title: p.title, status: p.status })),
                })),
            );
        },
    ),
    read(
        "get_freeze",
        "The weekly freeze: the open one (when it closes) or when the next opens, the last one and what came of it, and per project its bar and how many ideas wait. The bar is what goes ahead at the close when the user doesn't decide: nothing, minor_fixes (fixes up to S), small_features (anything up to S), anything (never business).",
        {},
        async (_, { deps, at }) => {
            const o = deps.freeze.overview(at);
            return json({
                open: o.freeze && { openedAt: o.freeze.openedAt, closesAt: o.freeze.closesAt },
                nextAt: o.nextAt,
                last: o.last && { closedAt: o.last.closedAt, closedBy: o.last.closedBy, go: o.last.go, waiting: o.last.waiting, vetoed: o.last.vetoed },
                projects: o.projects.map((x) => ({ projectId: x.project.id, project: x.project.name, bar: x.bar, waiting: x.waiting.length, undecided: x.waiting.filter((p) => p.status === "open").length })),
                urgent: o.urgent.map((p) => ({ ideaId: p.id, title: p.title })),
            });
        },
    ),
    read(
        "get_week",
        "A week, for \"what did you do this week?\": per project the ideas you dreamt that week with the user's decision (go, deferred, vetoed, open; decidedBy bar: the project's bar let it through at the freeze), what you built (branch, commits, its review: waiting, merging, approved, declined, changed, reworked; whether it's merged; how to try it; problems), parked and failed builds, failed dreams, and tokens (yours on your own vs the user's, weighted like the budget); the changes the user answered that week (approved means merged; by auto: approved after waiting; by outside: they merged or deleted it themselves); and how the week's freeze closed. A week ends when a freeze closes. Leave week out for the running one; earlier ones by the ids in `weeks`.",
        { week: { type: "integer", description: "A week's id from `weeks` in an earlier answer; the running week if left out" } },
        async (input, { deps, at }) => {
            const id = optInt(input.week, "week");
            const w = await week(deps, id ?? "current", at);
            if (!w) throw new Error(`There's no week ${String(id)}. Leave week out for the running one.`);
            return json({
                id: w.id,
                start: w.start,
                end: w.end,
                running: w.current,
                freezeOpensAt: w.opensAt,
                totals: w.totals,
                projects: w.projects.map((p) => ({
                    project: p.name,
                    bar: p.bar,
                    ideas: p.ideas.map((i) => ({ id: i.id, title: i.title, status: i.status, ...(i.decidedBy === "bar" ? { decidedBy: "bar" } : {}) })),
                    builds: p.builds.map((b) => ({
                        buildId: b.buildId,
                        ideaId: b.proposalId,
                        title: b.title,
                        status: b.status,
                        branch: b.branch,
                        commits: b.commits,
                        merge: b.merge,
                        review: b.review,
                        tryIt: clip(b.tryIt, 600),
                        ...(b.problems.length ? { problems: b.problems } : {}),
                        ...(b.error ? { error: clip(b.error, 200) } : {}),
                    })),
                    ...(p.failedDreams.length ? { failedDreams: p.failedDreams.length } : {}),
                    ...(p.wentAhead.length ? { wentAheadOnTheBar: p.wentAhead.map((x) => x.title) } : {}),
                    tokens: p.tokens,
                })),
                nothingIn: w.quiet,
                answeredReviews: w.reviews.map((r) => ({ title: r.title, project: r.project, answer: r.state === "reworked" ? "changed" : r.state, by: r.by, at: r.at })),
                freeze: w.freeze,
                weeks: listWeeks(deps.store)
                    .slice(0, 6)
                    .map((x) => ({ id: x.id, start: x.start, end: x.end })),
            });
        },
    ),
    read(
        "list_reviews",
        "Changes you built that wait for the user's review, oldest first, and the ones answered lately. Each: reviewId, title, project, branch and commits, how to try it (from your summary), problems (the harness's findings and your PROBLEM: lines), state (waiting, merging; answered: approved = merged, declined, changed = sent back to you, reworked = that rework is done and waits as its own review), what went wrong last time (note), when it's approved by itself if the user set that. A project's next build waits until its change is answered.",
        {},
        async (_, { deps }) => {
            const { waiting, answered } = deps.reviews.list();
            const short = (r: (typeof waiting)[number]) => ({
                reviewId: r.id,
                ideaId: r.proposalId,
                title: r.title,
                project: r.project,
                state: r.state,
                branch: r.branch,
                commits: r.commits,
                since: r.createdAt,
                ...(r.note ? { note: clip(r.note, 300) } : {}),
            });
            return json({
                waiting: waiting.map((r) => ({
                    ...short(r),
                    howToTryIt: clip(r.tryIt, 800),
                    ...(r.problems.length ? { problems: r.problems } : {}),
                    ...(r.autoApproveAt ? { approvedByItselfAt: r.autoApproveAt } : {}),
                    approvingPushes: r.pushOnApprove,
                })),
                answered: answered.slice(0, 10).map((r) => ({ ...short(r), decidedBy: r.decidedBy, decidedAt: r.decidedAt, ...(r.comment ? { comment: clip(r.comment, 200) } : {}) })),
            });
        },
    ),
    read(
        "get_settings",
        "Settings as they are in effect: central ones, or a project's (only those a project may set, with what it inherits). Each has its path (for set_setting), label as the app shows it, value, where the value comes from, and what it accepts.",
        { projectId: PROJECT_ID },
        async (input, { deps }) => {
            const projectId = optInt(input.projectId, "projectId");
            if (projectId !== undefined) projectOf(deps, projectId);
            return json(
                deps.config.describe(projectId).map((s) => ({
                    path: s.path,
                    section: sectionTitle(s.section),
                    label: s.label,
                    description: s.description,
                    value: typeof s.value === "string" ? clip(s.value, 300) : s.value,
                    origin: s.origin,
                    ...(s.inherited !== undefined ? { inherited: typeof s.inherited === "string" ? clip(s.inherited, 300) : s.inherited } : {}),
                    kind: s.kind,
                    ...(s.options ? { options: s.options } : {}),
                    ...(s.followsLabel ? { emptyMeans: s.followsLabel } : {}),
                    ...(s.min !== undefined ? { min: s.min, max: s.max } : {}),
                    perProject: s.perProject,
                })),
            );
        },
    ),

    read(
        "get_work_habits",
        "When the user works, from git over the last 90 days: their commits per project and overall by weekday and hour, the hours they usually commit, each project's last commit and how many days it's been quiet; and working on your own as it's set now (each project's mode: any_time, nights_only or never).",
        {},
        async (_, { deps, at }) => habitsFor(deps, at),
    ),

    act(
        "propose_schedule",
        "Propose when you work on your own, as a week the user sees under your reply with Yes, do it and Not yet. Nothing changes until they say yes; their yes applies it and switches working on your own on. Propose again to change it (the old one is replaced). One window a day: fromHour until toHour (22 until 7 is nights; a night belongs to the day it began; 0 until 24 is any time). Inside it, the night (10 PM to 8 AM) has no limit and the day (8 AM to 10 PM) allows daytimeCap builds or dreams a day; 0 means nothing by day. projects: per project any_time, nights_only (theirs day to day) or never (off limits); ones left out keep what they have. A project switched off stays off.",
        {
            days: { type: "string", enum: DAYS },
            fromHour: { type: "integer", minimum: 0, maximum: 23 },
            toHour: { type: "integer", minimum: 0, maximum: 24 },
            daytimeCap: { type: "integer", minimum: 0, maximum: 50 },
            projects: {
                type: "array",
                items: { type: "object", properties: { projectId: PROJECT_ID, mode: { type: "string", enum: MODES } }, required: ["projectId", "mode"] },
            },
        },
        ["days", "fromHour", "toHour", "daytimeCap"],
        async (input, ctx) => {
            const s = proposal(input, ctx.deps.store, ctx.deps.config);
            ctx.proposed.push(s);
            return json({ shown: scheduleWords(s), note: "The user sees this week drawn under your reply, with Yes, do it and Not yet. Say what you propose in a sentence or two, as a proposal (nothing is set yet); don't repeat it hour by hour or explain the buttons." });
        },
    ),
    act(
        "decide_idea",
        "Decide on an idea, as the Go / Defer / Veto buttons do. go: build it; defer: not this week; veto: drop it; undo: back to undecided.",
        { ideaId: IDEA_ID, decision: { type: "string", enum: ["go", "defer", "veto", "undo"] } },
        ["ideaId", "decision"],
        async (input, ctx) => {
            const before = ideaOf(ctx.deps, input.ideaId);
            const decision = input.decision as Decision;
            if (!["go", "defer", "veto", "undo"].includes(decision)) throw new Error("decision must be go, defer, veto or undo.");
            const p = ctx.deps.freeze.decide(before.id, decision);
            if (p.status === before.status) return json({ unchanged: `It was ${p.status} already.` });
            const text = { go: `Said Go to ${p.title}`, defer: `Deferred ${p.title}`, veto: `Vetoed ${p.title}`, undo: `Took back the decision on ${p.title}` }[decision as "go"];
            return did(ctx, text, { kind: "decide", proposalId: p.id, decision: UNDO_DECISION[before.status] });
        },
    ),
    act(
        "rework_idea",
        "Have an idea reworked with the user's feedback, as its Change button does: a reviser rewrites the idea itself. Takes a minute or two.",
        { ideaId: IDEA_ID, feedback: { type: "string", description: "What's wrong and what the user wants instead, in their words" } },
        ["ideaId", "feedback"],
        async (input, ctx) => {
            const before = ideaOf(ctx.deps, input.ideaId);
            const feedback = typeof input.feedback === "string" ? input.feedback.trim() : "";
            if (!feedback) throw new Error("feedback is required.");
            if (feedback.length > 4000) throw new Error("feedback is too long.");
            const out = await rework(before, feedback, { store: ctx.deps.store, config: ctx.deps.config, signal: ctx.signal });
            if ("error" in out) throw new Error(`The rework failed: ${out.error}`);
            const { title, what, why, kind, size, urgent } = before;
            ctx.done.push({ text: `Reworked ${out.proposal.title}`, undo: { kind: "revise", proposalId: before.id, proposal: { title, what, why, kind, size, urgent } } });
            return json({ done: `Reworked ${before.title}`, now: { title: out.proposal.title, what: out.proposal.what, why: out.proposal.why, kind: out.proposal.kind, size: out.proposal.size } });
        },
    ),
    act(
        "start_work",
        "Start a work session, as Start working / Start dreaming do. work: build the Go'd queue; dream: dream up ideas about every project, or only projectId.",
        { kind: { type: "string", enum: ["work", "dream"] }, projectId: PROJECT_ID },
        ["kind"],
        async (input, ctx) => {
            if (input.kind !== "work" && input.kind !== "dream") throw new Error("kind must be work or dream.");
            const project = input.projectId === undefined || input.projectId === null ? null : projectOf(ctx.deps, input.projectId);
            await ctx.deps.work.start(input.kind, project?.id);
            const text = input.kind === "work" ? (project ? `Started building in ${project.name}` : "Started building") : project ? `Started dreaming about ${project.name}` : "Started dreaming";
            return did(ctx, text);
        },
    ),
    act("stop_work", "Stop: the current build or dream finishes, then the session ends.", {}, [], async (_, ctx) => {
        if (!ctx.deps.work.current()) throw new Error("Nothing is running.");
        ctx.deps.work.stop();
        return did(ctx, "Stopping after the current one");
    }),
    act("retry_build", "Try a failed build again, as its Try again does: its idea goes back into the queue (start_work builds it).", { buildId: { type: "integer" } }, ["buildId"], async (input, ctx) => {
        const id = int(input.buildId, "buildId");
        const build = ctx.deps.store.getBuild(id);
        if (!build) throw new Error(`There's no build ${id}.`);
        ctx.deps.work.retry(id);
        return did(ctx, `Put ${ctx.deps.store.getProposal(build.proposalId)?.title ?? "it"} back in the queue`);
    }),
    act(
        "pause",
        "Hold back your own work until a time, as Pause on the Now page does; a running session stops like Stop. Use the choices where they fit, else an ISO time with the offset.",
        { until: { type: "string", description: "rest_of_today, tomorrow_morning (9:00), monday_morning (9:00), until_resume, or an ISO time" } },
        ["until"],
        async (input, ctx) => {
            const until = pauseUntil(String(input.until ?? ""), ctx.at);
            const before = ctx.deps.work.pausedUntil(ctx.at);
            ctx.deps.work.pause(until);
            return did(ctx, pauseLine(until?.toISOString() ?? null, ctx.at), before ? { kind: "pause", until: before.until } : { kind: "resume" });
        },
    ),
    act("resume", "Lift the pause, as Resume does.", {}, [], async (_, ctx) => {
        const before = ctx.deps.work.pausedUntil(ctx.at);
        if (!before) throw new Error("He isn't paused.");
        ctx.deps.work.resume();
        return did(ctx, "Resumed", { kind: "pause", until: before.until });
    }),
    act(
        "pause_work",
        "Pause work, as the widget's Pause does: a running build is put away and parked until the user is done with the project; a dream just stops.",
        { need: { type: "string", enum: NEEDS, description: "How long the user needs the project: 15m, 1h, today, or done (until they're done there)" } },
        ["need"],
        async (input, ctx) => {
            const need = input.need as Need;
            if (!NEEDS.includes(need)) throw new Error(`need must be one of ${NEEDS.join(", ")}.`);
            const build = ctx.deps.store.runningBuild();
            ctx.deps.work.pauseWork(need, ctx.at);
            if (!build) return did(ctx, "Stopping the dream");
            const name = ctx.deps.store.getProject(build.projectId)?.name ?? "the project";
            const span = { "15m": "for 15 minutes", "1h": "for an hour", today: "for the rest of today", done: "until you're done" }[need];
            return did(ctx, `Putting ${name} back for you, ${span}`);
        },
    ),
    act(
        "switch_project",
        "Switch a project on or off, as its switch in the sidebar does. Off, you leave it alone: no dreams, no builds; a build there is put away.",
        { projectId: PROJECT_ID, on: { type: "boolean" } },
        ["projectId", "on"],
        async (input, ctx) => {
            const project = projectOf(ctx.deps, input.projectId);
            if (typeof input.on !== "boolean") throw new Error("on must be true or false.");
            if (project.off === !input.on) return json({ unchanged: `${project.name} is ${input.on ? "on" : "off"} already.` });
            await ctx.deps.work.switchProject(project.id, input.on);
            return did(ctx, `Switched ${project.name} ${input.on ? "on" : "off"}`, { kind: "switch", projectId: project.id, on: !input.on });
        },
    ),
    act(
        "change_freeze",
        "The weekly freeze, as the freeze page's buttons do. open: open it now; close: close it (the bars decide what was left open); postpone: an open freeze stays open a day longer, a coming one opens a day later.",
        { action: { type: "string", enum: ["open", "close", "postpone"] } },
        ["action"],
        async (input, ctx) => {
            const { freeze, store } = ctx.deps;
            if (input.action === "open") {
                freeze.open(ctx.at);
                return did(ctx, "Opened the freeze");
            }
            if (input.action === "close") {
                freeze.close("you");
                return did(ctx, "Closed the freeze");
            }
            if (input.action !== "postpone") throw new Error("action must be open, close or postpone.");
            const wasOpen = store.openFreeze() !== null;
            freeze.postpone(ctx.at);
            return did(ctx, wasOpen ? "Kept the freeze open a day longer" : `Moved the freeze to ${whenSaid(freeze.nextAt(ctx.at).toISOString(), ctx.at).replace(/^on /, "")}`);
        },
    ),
    act(
        "set_setting",
        "Change a setting, as the Settings page does: centrally, or for one project (only settings a project may set). null takes it back: centrally to the default, in a project to the central value. Look the path up with get_settings first.",
        { path: { type: "string" }, value: { type: ["string", "number", "boolean", "null"] }, projectId: PROJECT_ID },
        ["path", "value"],
        async (input, ctx) => {
            const { config } = ctx.deps;
            const path = String(input.path ?? "");
            const project = input.projectId === undefined || input.projectId === null ? null : projectOf(ctx.deps, input.projectId);
            const value = input.value === undefined ? null : (input.value as SettingValue | null);
            const before = config.describe(project?.id).find((s) => s.path === path);
            if (!before) throw new Error(project ? `${path} isn't a setting a project may set.` : `There's no setting ${path}.`);
            if (path === "auto.enabled" && value === true && !config.autoSetUp()) throw new Error("Working on your own isn't set up yet: propose a week with propose_schedule. The user's Yes under it switches it on.");
            const own = before.origin === (project ? "project" : "central") ? before.value : null;
            if (project) config.setForProject(project.id, path, value);
            else config.setCentral(path, value);
            const where = project ? ` in ${project.name}` : "";
            const text =
                value === null
                    ? `Set ${before.label}${where} back to the ${project ? "central value" : "default"}`
                    : before.kind === "longtext" || (typeof value === "string" && value.length > 60)
                      ? `Changed ${before.label}${where}`
                      : `Set ${before.label}${where} to ${shownValue(value)}`;
            return did(ctx, text, { kind: "setting", projectId: project?.id ?? null, path, value: own });
        },
    ),
    act(
        "set_direction",
        "Set the direction for a project's dreams, in the user's words (\"try more subscription stuff\"); dreams look there first. Without projectId it's for all projects. An empty text clears it.",
        { projectId: PROJECT_ID, direction: { type: "string" } },
        ["direction"],
        async (input, ctx) => {
            const { config } = ctx.deps;
            const project = input.projectId === undefined || input.projectId === null ? null : projectOf(ctx.deps, input.projectId);
            const direction = typeof input.direction === "string" ? input.direction.trim() : "";
            const before = config.describe(project?.id).find((s) => s.path === DIRECTION)!;
            const own = before.origin === (project ? "project" : "central") ? before.value : null;
            // Cleared in a project: none there, even when there's one for all projects
            const value = direction ? direction : project && before.inherited ? "" : null;
            if (project) config.setForProject(project.id, DIRECTION, value);
            else config.setCentral(DIRECTION, value);
            const whose = project ? `${project.name}'s` : "the";
            return did(ctx, direction ? `Set ${whose} direction: “${clip(direction, 80)}”` : `Cleared ${whose} direction`, { kind: "setting", projectId: project?.id ?? null, path: DIRECTION, value: own });
        },
    ),
    act(
        "answer_old_changes",
        "Answer your question about old uncommitted changes in a project (get_now oldChanges), as the Now page does. leave: you leave them alone; aside: your next build there sets them aside first.",
        { projectId: PROJECT_ID, answer: { type: "string", enum: ["leave", "aside"] } },
        ["projectId", "answer"],
        async (input, ctx) => {
            const project = projectOf(ctx.deps, input.projectId);
            if (input.answer !== "leave" && input.answer !== "aside") throw new Error("answer must be leave or aside.");
            const q = ctx.deps.aside.questions().find((x) => x.projectId === project.id);
            if (!q) throw new Error(`There's no question about changes in ${project.name}.`);
            ctx.deps.aside.answer(project.id, q.fingerprint, input.answer);
            await ctx.deps.work.recheck();
            return did(ctx, input.answer === "leave" ? `Leaving your changes in ${project.name} alone` : `Your changes in ${project.name} will be set aside`);
        },
    ),
    act("put_back_changes", "Put the user's set-aside changes back (get_now setAside), as Put them back does.", { stashId: { type: "integer" } }, ["stashId"], async (input, ctx) => {
        const id = int(input.stashId, "stashId");
        await ctx.deps.aside.putBack(id);
        return did(ctx, `Putting your changes back in ${basename(ctx.deps.store.getStash(id)!.repo)}`);
    }),
    act("keep_changes_aside", "Keep the user's set-aside changes aside for good and stop asking, as Keep them aside does.", { stashId: { type: "integer" } }, ["stashId"], async (input, ctx) => {
        const id = int(input.stashId, "stashId");
        ctx.deps.aside.keep(id);
        return did(ctx, `Keeping your changes in ${basename(ctx.deps.store.getStash(id)!.repo)} aside`);
    }),
    act(
        "approve_review",
        "Approve a change waiting for review (list_reviews), as its Approve does: it gets merged into the branch it was built from, the tests run, and it's pushed only if the project's setting says so. Only when the user clearly approves it.",
        { reviewId: { type: "integer" } },
        ["reviewId"],
        async (input, ctx) => {
            const id = int(input.reviewId, "reviewId");
            await ctx.deps.reviews.approve(id, "you");
            return did(ctx, `Merging ${reviewTitle(ctx.deps, id)}`);
        },
    ),
    act(
        "decline_review",
        "Decline a change waiting for review, as its Decline does: it's dropped. Its branch stays unless deleteBranch is true (only when the user asks for the branch to go; it's deleted on this computer only, never on a remote).",
        { reviewId: { type: "integer" }, deleteBranch: { type: "boolean" } },
        ["reviewId"],
        async (input, ctx) => {
            const id = int(input.reviewId, "reviewId");
            const deleteBranch = input.deleteBranch === true;
            await ctx.deps.reviews.decline(id, deleteBranch);
            const title = reviewTitle(ctx.deps, id);
            return did(ctx, deleteBranch ? `Declined ${title} and deleting its branch` : `Declined ${title}`, deleteBranch ? null : { kind: "review", reviewId: id });
        },
    ),
    act(
        "change_review",
        "Send a change back with the user's comment on how it's built, as its Change does: the project's next build continues the same branch with that comment. For changing the idea itself before it's built, use rework_idea.",
        { reviewId: { type: "integer" }, comment: { type: "string", description: "What should change, in the user's words" } },
        ["reviewId", "comment"],
        async (input, ctx) => {
            const id = int(input.reviewId, "reviewId");
            await ctx.deps.reviews.change(id, typeof input.comment === "string" ? input.comment : "");
            return did(ctx, `Sent ${reviewTitle(ctx.deps, id)} back to rework`, { kind: "review", reviewId: id });
        },
    ),
];

const reviewTitle = (deps: TalkDeps, id: number) => deps.store.getProposal(deps.store.getReview(id)?.proposalId ?? -1)?.title ?? "it";

/** Reverses an action through the same services */
export async function undo(deps: TalkDeps, u: Undo, at = new Date()): Promise<void> {
    switch (u.kind) {
        case "decide":
            deps.freeze.decide(u.proposalId, u.decision);
            return;
        case "revise":
            deps.store.reviseProposal(u.proposalId, u.proposal);
            return;
        case "pause":
            // A pause whose time passed meanwhile is simply over
            if (u.until !== null && Date.parse(u.until) <= at.getTime()) deps.work.resume();
            else deps.work.pause(u.until === null ? null : new Date(u.until));
            return;
        case "resume":
            deps.work.resume();
            return;
        case "switch":
            await deps.work.switchProject(u.projectId, u.on);
            return;
        case "setting":
            if (u.projectId === null) deps.config.setCentral(u.path, u.value);
            else deps.config.setForProject(u.projectId, u.path, u.value);
            return;
        case "settings":
            for (const c of [...u.changes].reverse()) {
                if (c.projectId === null) deps.config.setCentral(c.path, c.value);
                else if (deps.store.getProject(c.projectId)) deps.config.setForProject(c.projectId, c.path, c.value);
            }
            await deps.work.recheck();
            return;
        case "review":
            deps.reviews.reopen(u.reviewId);
            await deps.work.recheck();
    }
}
