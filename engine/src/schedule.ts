// Timothy starts work on his own. Once a minute, when that's switched on, nothing holds him
// back (a pause, the freeze, a running session, his hours, the daytime limit, the battery)
// and something is to do in a project you're not working in, he builds the Go'd queue there,
// or else dreams about a project not dreamt about lately. He never stops what you started,
// and the buttons ignore all of this.
import type { Aside } from "./aside.ts";
import type { Battery } from "./power.ts";
import type { Settings, SettingsService } from "./settings.ts";
import type { SignReader } from "./signs.ts";
import type { Project, Store } from "./store.ts";
import { overBudget, type UsageService, type UsageView, type WindowUse } from "./usage.ts";
import { WorkError, type Next, type WorkKind, type WorkService } from "./work.ts";

// Daytime, when the daily limit counts: from 8:00 until 22:00 local time
export const DAYTIME = { from: 8, to: 22 } as const;
const HOUR = 3_600_000;

type Auto = Settings["auto"];

/** What he knows about one project when deciding */
export interface Candidate {
    readonly id: number;
    readonly name: string;
    // The project lets him start on his own
    readonly allowed: boolean;
    // You're working in it: it holds uncommitted changes, or you showed signs of work lately
    readonly active: "changes" | "working" | null;
    // Only a pause with a set time keeps him out (no signs of you): free again then (ms)
    readonly heldUntil?: number;
    // Go'd proposals he could build there (counting ones only your changes hold back)
    readonly builds: number;
    // When a dream about it is due (ms); null: nothing to read
    readonly dreamDueAt: number | null;
    // When a dream may come early, with capacity left over before a reset (half the wait); only once dreamt about
    readonly dreamEarlyAt?: number | null;
    // Its daily token budget for his own work is used up: nothing more there today
    readonly overBudget?: boolean;
    // Go'd ideas there wait behind this change, until you review it
    readonly review?: string;
}

/** A usage window as the plan needs it: percent used, and when it resets (ms; null: not known) */
export interface PlanWindow {
    readonly used: number;
    readonly resetAt: number | null;
}

// Leftover capacity: a window resetting this soon with less than this used is worth spending
export const LEFTOVER = { fiveHour: { withinMs: HOUR, below: 50 }, week: { withinMs: 24 * HOUR, below: 60 } } as const;

export interface PlanFacts {
    readonly at: Date;
    readonly auto: Auto;
    readonly paused: { readonly until: string | null } | null;
    readonly freezeOpen: boolean;
    readonly session: { readonly auto: boolean } | null;
    // What he started on his own during today's daytime
    readonly autoStartsToday: number;
    // null: no battery, or not known
    readonly battery: Battery | null;
    // null: not looked at yet
    readonly projects: readonly Candidate[] | null;
    // Your plan's windows as dario reads them; a window that's null or missing is unknown and never holds him back
    readonly usage?: { readonly fiveHour: PlanWindow | null; readonly week: PlanWindow | null } | null;
    // The `usage.*` settings; none: no limits
    readonly limits?: Settings["usage"];
}

/** A window resets soon with plenty unused: worth spending inside his hours */
export function leftover(f: Pick<PlanFacts, "at" | "usage" | "limits">): boolean {
    if (!f.limits?.leftover || !f.usage) return false;
    const now = f.at.getTime();
    const soon = (w: PlanWindow | null, l: { withinMs: number; below: number }) => !!w && w.resetAt !== null && w.resetAt > now && w.resetAt - now <= l.withinMs && w.used < l.below;
    return soon(f.usage.fiveHour, LEFTOVER.fiveHour) || soon(f.usage.week, LEFTOVER.week);
}

export interface Plan {
    readonly next: Next;
    readonly start?: { readonly kind: WorkKind; readonly projects: readonly number[] };
}

const dayAllowed = (day: number, days: string) => days === "every_day" || (days === "weekdays" ? day >= 1 && day <= 5 : day === 0 || day === 6);

/** Whether `t` is inside his hours; a night that runs past midnight belongs to the day it began */
export function inWindow(t: Date, a: Pick<Auto, "days" | "fromHour" | "toHour">): boolean {
    const from = Math.floor(a.fromHour);
    const to = Math.floor(a.toHour);
    const h = t.getHours();
    if (from === to || (from === 0 && to >= 24)) return dayAllowed(t.getDay(), a.days);
    if (from < to) return h >= from && h < to && dayAllowed(t.getDay(), a.days);
    if (h >= from) return dayAllowed(t.getDay(), a.days);
    return h < to && dayAllowed((t.getDay() + 6) % 7, a.days);
}

export const isDaytime = (t: Date) => t.getHours() >= DAYTIME.from && t.getHours() < DAYTIME.to;

/** `at`'s day at `hour`:00 */
const atHour = (at: Date, hour: number) => {
    const d = new Date(at);
    d.setHours(hour, 0, 0, 0);
    return d;
};

/** The first whole hour from `from` on that's inside his hours, within a week */
function firstInWindow(from: Date, a: Auto): Date | null {
    const t = new Date(from);
    for (let i = 0; i < 24 * 8; i++, t.setHours(t.getHours() + 1)) if (inWindow(t, a)) return new Date(t);
    return null;
}

/** The next whole hour after `at` */
const nextHour = (at: Date) => {
    const d = new Date(at);
    d.setHours(d.getHours() + 1, 0, 0, 0);
    return d;
};

/** What holds him back, and what he starts if nothing does */
export function plan(f: PlanFacts): Plan {
    const a = f.auto;
    if (f.paused) return { next: { kind: "paused", until: f.paused.until } };
    if (!a.enabled) return { next: { kind: "manual" } };
    if (f.freezeOpen) return { next: { kind: "freeze" } };
    // A session you started: after it, his own hours again (when they next begin; null: they're on now)
    if (f.session) return { next: { kind: "working", auto: f.session.auto, hoursAt: f.session.auto || inWindow(f.at, a) ? null : (firstInWindow(nextHour(f.at), a)?.toISOString() ?? null) } };
    if (!inWindow(f.at, a)) {
        const at = firstInWindow(nextHour(f.at), a);
        return { next: at ? { kind: "at", at: at.toISOString() } : { kind: "nothing" } };
    }
    // Your plan: the week first (it lasts longest), then the 5-hour window; unknown never holds him back
    const u = f.usage;
    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    if (f.limits && u?.week && u.week.used > f.limits.week) return { next: { kind: "week", used: u.week.used, resetAt: iso(u.week.resetAt) } };
    const fiveHourLimit = isDaytime(f.at) ? f.limits?.dayFiveHour : f.limits?.nightFiveHour;
    if (fiveHourLimit !== undefined && u?.fiveHour && u.fiveHour.used > fiveHourLimit) return { next: { kind: "window", used: u.fiveHour.used, resetAt: iso(u.fiveHour.resetAt) } };
    const spare = leftover(f);
    // Capacity left over before a reset: one more by day (never when you set no daytime work at all)
    const cap = a.daytimeCap > 0 && spare ? a.daytimeCap + 1 : a.daytimeCap;
    if (isDaytime(f.at) && f.autoStartsToday >= cap) {
        const until = firstInWindow(atHour(f.at, DAYTIME.to), a);
        return { next: { kind: "capped", done: f.autoStartsToday, cap, until: until?.toISOString() ?? null } };
    }
    const b = f.battery;
    if (b && !b.onPower && b.percent !== null && b.percent < a.batteryStart) return { next: { kind: "battery", percent: b.percent } };
    if (!f.projects) return { next: { kind: "soon" } };

    const now = f.at.getTime();
    const allowed = f.projects.filter((p) => p.allowed);
    // Projects whose budget is used up wait for tomorrow
    const spent = allowed.filter((p) => p.overBudget);
    const mine = allowed.filter((p) => !p.overBudget);
    // With capacity left over, a dream may come early (half the wait)
    const due = (p: Candidate) => (p.dreamDueAt !== null && p.dreamDueAt <= now) || (spare && p.dreamEarlyAt != null && p.dreamEarlyAt <= now);
    const free = mine.filter((p) => !p.active);
    const builds = free.filter((p) => p.builds > 0);
    if (builds.length) return { next: { kind: "soon" }, start: { kind: "work", projects: builds.map((p) => p.id) } };
    const dreams = free.filter(due);
    if (dreams.length) return { next: { kind: "soon" }, start: { kind: "dream", projects: dreams.map((p) => p.id) } };
    const held = mine.filter((p) => p.active && (p.builds > 0 || due(p)));
    // Held only by a pause with a set time (you paused him and aren't otherwise there): he knows when he goes on
    const timed = held.every((p) => p.heldUntil !== undefined);
    const there = held.filter((p) => p.heldUntil === undefined);
    if (held.length && !timed) return { next: { kind: "waiting", projects: there.map((p) => p.name), changes: there.every((p) => p.active === "changes") } };
    // Builds wait behind a change you haven't reviewed: that's what he waits for, more than any later start
    const reviewing = mine.filter((p) => p.review);
    if (reviewing.length) return { next: { kind: "review", projects: reviewing.map((p) => ({ project: p.name, title: p.review! })) } };
    const soonest = Math.min(
        ...mine.flatMap((p) => {
            const ready = p.builds > 0 ? now : p.dreamDueAt;
            if (ready === null) return [];
            return [p.heldUntil !== undefined ? Math.max(p.heldUntil, ready) : ready];
        }),
    );
    const waitingOnBudget = spent.filter((p) => p.builds > 0 || due(p));
    const tomorrow = atHour(f.at, 24).getTime();
    if (waitingOnBudget.length && !(soonest < tomorrow)) {
        const at = firstInWindow(new Date(tomorrow), a);
        return { next: { kind: "budget", projects: waitingOnBudget.map((p) => p.name), at: at?.toISOString() ?? null } };
    }
    if (!Number.isFinite(soonest)) return { next: { kind: "nothing" } };
    const d = new Date(soonest);
    const at = inWindow(d, a) ? d : firstInWindow(nextHour(d), a);
    return { next: at ? { kind: "at", at: at.toISOString() } : { kind: "nothing" } };
}

export interface Probes {
    readonly battery: () => Promise<Battery | null>;
    readonly signs: SignReader;
    readonly clock?: () => Date;
    // dario's usage windows; none: unknown, which never holds him back
    readonly usage?: UsageService;
}

/** A window as of `at`: one whose reset passed since dario was asked has started over */
function planWindow(w: WindowUse | null, at: Date): PlanWindow | null {
    if (!w) return null;
    const resetAt = w.resetAt === null ? null : Date.parse(w.resetAt);
    return resetAt !== null && resetAt <= at.getTime() ? { used: 0, resetAt: null } : { used: w.usedPercent, resetAt };
}

export class Scheduler {
    private projects: Candidate[] | null = null;
    private battery: Battery | null = null;
    private ticking: Promise<void> | null = null;
    private readonly clock: () => Date;

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly work: WorkService,
        private readonly probes: Probes,
        private readonly aside: Aside | null = null,
    ) {
        this.clock = probes.clock ?? (() => new Date());
        work.schedule = (at) => this.next(at);
        // What the last look found is stale once a session ends (its builds are done, a project is held) or you answer about old changes
        work.relook = () => this.tick();
    }

    private facts(at: Date, projects: Candidate[] | null, usage: UsageView | null = this.probes.usage?.peek() ?? null): PlanFacts {
        const session = this.work.current();
        const settings = this.config.effective();
        return {
            at,
            auto: settings.auto,
            usage: usage && { fiveHour: planWindow(usage.fiveHour, at), week: planWindow(usage.week, at) },
            limits: settings.usage,
            paused: this.work.pausedUntil(at),
            freezeOpen: this.store.openFreeze() !== null,
            session: session && { auto: session.auto },
            autoStartsToday: this.store.autoStarts(atHour(at, DAYTIME.from).toISOString(), atHour(at, DAYTIME.to).toISOString()),
            battery: this.battery,
            projects,
        };
    }

    /** When he works next on his own, from what the last tick found */
    next(at = this.clock()): Next {
        return plan(this.facts(at, this.projects)).next;
    }

    /** Run every minute, and when a session ends; a look already under way is waited for, not doubled */
    tick(): Promise<void> {
        this.ticking ??= this.step(this.clock())
            .catch((e: Error) => console.error(`Schedule failed: ${e.message}`))
            .finally(() => {
                this.ticking = null;
            });
        return this.ticking;
    }

    private low(battery: Battery | null, a: Auto): boolean {
        return !!battery && !battery.onPower && battery.percent !== null && battery.percent <= a.batteryStop;
    }

    private async step(at: Date): Promise<void> {
        const a = this.config.effective().auto;
        if (!a.enabled) {
            this.probes.signs.forget();
            this.projects = null;
            return;
        }
        this.battery = await this.probes.battery();
        // His own session ends on a low battery, like Stop; one you started goes on
        if (this.work.current()?.auto && this.low(this.battery, a)) this.work.stop();

        const all = this.store.listProjects();
        await this.probes.signs.look(all, this.workingIn(), at.getTime());
        // Asked at most once a minute; a dario that doesn't answer is unknown
        const usage = (await this.probes.usage?.read()) ?? null;
        // Only look closer when nothing else holds him back
        if (plan(this.facts(at, null, usage)).next.kind !== "soon") return;
        this.projects = await this.candidates(all, at);
        const decided = plan(this.facts(at, this.projects, usage));
        if (!decided.start) return;
        await this.work.start(decided.start.kind, undefined, { projects: decided.start.projects, gate: (id) => this.gate(id) }).catch((e: Error) => {
            if (!(e instanceof WorkError)) throw e;
        });
    }

    /** Before each build or dream of his own session: still his time, your plan has room, and still a project you're not in and with budget left */
    private async gate(projectId: number): Promise<"go" | "skip" | "end"> {
        const at = this.clock();
        const battery = await this.probes.battery();
        const usage = (await this.probes.usage?.read()) ?? null;
        // Once started he goes on down to the stop level
        const facts = { ...this.facts(at, null, usage), session: null, battery: this.low(battery, this.config.effective().auto) ? battery : null };
        if (plan(facts).next.kind !== "soon") return "end";
        const project = this.store.getProject(projectId);
        if (!project) return "skip";
        const [c] = await this.candidates([project], at);
        return c!.allowed && !c!.active && !c!.overBudget ? "go" : "skip";
    }

    private workingIn(): Set<number> {
        const build = this.store.runningBuild();
        return new Set([...(build ? [build.projectId] : []), ...this.store.runningDreams().map((d) => d.projectId)]);
    }

    private async candidates(projects: readonly Project[], at: Date): Promise<Candidate[]> {
        const queue = this.work.queue();
        const parked = this.work.parked();
        const reviews = this.work.reviewsWaiting().filter((r) => r.held > 0);
        const now = at.getTime();
        return Promise.all(
            projects.map(async (p): Promise<Candidate> => {
                const a = this.config.effective(p.id).auto;
                const last = this.store.dreamRuns(p.id, 1)[0];
                const dreamDueAt = p.codeFolders.length + p.docFolders.length === 0 ? null : last ? Date.parse(last.startedAt) + a.dreamEveryHours * HOUR : 0;
                const dreamEarlyAt = dreamDueAt !== null && last ? Date.parse(last.startedAt) + (a.dreamEveryHours / 2) * HOUR : null;
                const review = reviews.find((r) => r.projectId === p.id)?.title;
                const base = {
                    id: p.id,
                    name: p.name,
                    // Switched off: not even a candidate for later
                    allowed: a.allowed && !p.off,
                    dreamDueAt,
                    dreamEarlyAt,
                    overBudget: overBudget(this.store, this.config, p.id, at),
                    ...(review !== undefined ? { review } : {}),
                };
                if (!base.allowed) return { ...base, active: null, builds: 0 };
                const signs = await this.probes.signs.of(p);
                const items = queue.filter((q) => q.projectId === p.id);
                // Old changes you said he may set aside don't keep him out
                const aside = signs.dirty && this.aside ? await this.aside.consider(p, now, items.length > 0 || (dreamDueAt !== null && dreamDueAt <= now)) : false;
                const dirty = signs.dirty && !aside;
                // You paused him here: out until the time you needed is over, or (until you're done) as if you'd just been working
                const paused = parked.filter((b) => b.projectId === p.id);
                const holds = paused.flatMap((b) => (b.hold.until !== null && Date.parse(b.hold.until) > now ? [Date.parse(b.hold.until)] : []));
                const lastAt = Math.max(signs.lastAt, ...paused.filter((b) => b.hold.done).map((b) => Date.parse(b.finishedAt ?? b.startedAt)));
                const recent = now - lastAt < a.activeHours * HOUR;
                // Yours day to day: out until the night begins
                if (!a.daytime && isDaytime(at)) holds.push(atHour(at, DAYTIME.to).getTime());
                const active = dirty ? "changes" : holds.length || recent ? "working" : null;
                const reasons = dirty ? [] : await Promise.all(items.map((q) => this.work.blocked(q.id)));
                return {
                    ...base,
                    active,
                    ...(!dirty && !recent && holds.length ? { heldUntil: Math.max(...holds) } : {}),
                    builds: dirty ? items.length : reasons.filter((r) => r === null).length,
                };
            }),
        );
    }
}
