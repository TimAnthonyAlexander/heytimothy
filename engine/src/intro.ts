// The intro to working on his own: until it's set up, the Now page offers it, and Talk opens
// with a week Timothy proposes from your git habits. Your Yes under that week is the consent:
// only then are the settings applied and working on his own switched on. Nothing else is lifted.
import type { SettingValue } from "./config/registry.ts";
import type { SettingsService } from "./settings.ts";
import type { Store } from "./store.ts";

export const DAYS = ["every_day", "weekdays", "weekends"] as const;
export type Days = (typeof DAYS)[number];
// any_time: nights and by day; nights_only: yours day to day; never: off limits
export const MODES = ["any_time", "nights_only", "never"] as const;
export type Mode = (typeof MODES)[number];

/** A week he proposes, as the Talk panel shows it */
export interface Schedule {
    readonly days: Days;
    readonly fromHour: number;
    readonly toHour: number;
    readonly daytimeCap: number;
    // Every project; `off`: you switched it off, and it stays off
    readonly projects: readonly { readonly id: number; readonly name: string; readonly mode: Mode; readonly off: boolean }[];
    // open: waiting for your answer; replaced: he proposed another since
    readonly state: "open" | "yes" | "not_yet" | "replaced";
}

/** A setting's earlier own value, to put back; null: it had none */
export interface SettingChange {
    readonly projectId: number | null;
    readonly path: string;
    readonly value: SettingValue | null;
}

const NOT_NOW_KEY = "intro.notNowUntil";
const NOT_NOW_DAYS = 7;

/** Whether the Now page offers the intro: never set up, not put off lately, and a project to work in */
export function introOffered(store: Store, config: SettingsService, at = new Date()): boolean {
    if (config.autoSetUp()) return false;
    const until = store.getState(NOT_NOW_KEY);
    if (until && until > at.toISOString()) return false;
    return store.listProjects().some((p) => !p.off && p.codeFolders.length > 0);
}

/** Not now: the offer stays away for a while */
export function introLater(store: Store, at = new Date()): void {
    store.setState(NOT_NOW_KEY, new Date(at.getTime() + NOT_NOW_DAYS * 86_400_000).toISOString());
}

const modeOf = (config: SettingsService, id: number): Mode => {
    const a = config.effective(id).auto;
    return !a.allowed ? "never" : a.daytime ? "any_time" : "nights_only";
};

/** The settings in effect, as a week */
export function currentSchedule(store: Store, config: SettingsService): Omit<Schedule, "state"> {
    const a = config.effective().auto;
    return {
        days: a.days as Days,
        fromHour: Math.floor(a.fromHour),
        toHour: Math.floor(a.toHour),
        daytimeCap: a.daytimeCap,
        projects: store.listProjects().map((p) => ({ id: p.id, name: p.name, mode: modeOf(config, p.id), off: p.off })),
    };
}

const whole = (v: unknown, field: string, min: number, max: number): number => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new Error(`${field} must be a whole number from ${min} to ${max}.`);
    return v;
};

/** A proposal from the model's input; projects it leaves out keep what they have */
export function proposal(input: Record<string, unknown>, store: Store, config: SettingsService): Schedule {
    const now = currentSchedule(store, config);
    if (!DAYS.includes(input.days as Days)) throw new Error(`days must be one of ${DAYS.join(", ")}.`);
    const modes = new Map<number, Mode>();
    for (const x of Array.isArray(input.projects) ? (input.projects as Record<string, unknown>[]) : []) {
        if (!now.projects.some((p) => p.id === x?.projectId)) throw new Error(`There's no project ${String(x?.projectId)}. Look the projects up with list_projects.`);
        if (!MODES.includes(x.mode as Mode)) throw new Error(`mode must be one of ${MODES.join(", ")}.`);
        modes.set(x.projectId as number, x.mode as Mode);
    }
    return {
        days: input.days as Days,
        fromHour: whole(input.fromHour, "fromHour", 0, 23),
        toHour: whole(input.toHour, "toHour", 0, 24),
        daytimeCap: whole(input.daytimeCap, "daytimeCap", 0, 50),
        projects: now.projects.map((p) => ({ ...p, mode: modes.get(p.id) ?? p.mode })),
        state: "open",
    };
}

const hour = (h: number) => (h === 0 || h === 24 ? "midnight" : h === 12 ? "noon" : h < 12 ? `${h} AM` : `${h - 12} PM`);

/** The week in a few words, for the model: what the user sees drawn */
export function scheduleWords(s: Schedule): string {
    const days = { every_day: "every day", weekdays: "Monday to Friday", weekends: "Saturday and Sunday" }[s.days];
    const hours = s.fromHour === s.toHour || (s.fromHour === 0 && s.toHour >= 24) ? "any time" : `from ${hour(s.fromHour)} until ${hour(s.toHour)}`;
    const named = (mode: Mode) => s.projects.filter((p) => !p.off && p.mode === mode).map((p) => p.name);
    return [
        `${days}, ${hours}`,
        s.daytimeCap === 0 ? "nothing by day (8 AM to 10 PM)" : `by day (8 AM to 10 PM) at most ${s.daytimeCap} builds or dreams a day, nights unlimited`,
        named("any_time").length ? `any time in ${named("any_time").join(", ")}` : null,
        named("nights_only").length ? `only at night in ${named("nights_only").join(", ")}` : null,
        named("never").length ? `never in ${named("never").join(", ")}` : null,
        s.projects.some((p) => p.off) ? `switched off (stay off): ${s.projects.filter((p) => p.off).map((p) => p.name).join(", ")}` : null,
    ]
        .filter(Boolean)
        .join("; ");
}

/** Your Yes: the week's settings, then working on his own switched on. Returns what undoes it */
export function applySchedule(s: Schedule, store: Store, config: SettingsService): SettingChange[] {
    const changes: SettingChange[] = [];
    const own = (path: string, projectId?: number) => {
        const d = config.describe(projectId).find((x) => x.path === path)!;
        return d.origin === (projectId === undefined ? "central" : "project") ? d.value : null;
    };
    const central = (path: string, value: SettingValue) => {
        changes.push({ projectId: null, path, value: own(path) });
        config.setCentral(path, value);
    };
    central("auto.days", s.days);
    central("auto.fromHour", s.fromHour);
    central("auto.toHour", s.toHour);
    central("auto.daytimeCap", s.daytimeCap);
    for (const p of s.projects) {
        if (!store.getProject(p.id)) continue;
        const want: Record<string, boolean> = { "auto.allowed": p.mode !== "never", ...(p.mode !== "never" ? { "auto.daytime": p.mode === "any_time" } : {}) };
        for (const [path, value] of Object.entries(want)) {
            const d = config.describe(p.id).find((x) => x.path === path)!;
            if (d.value === value) continue;
            changes.push({ projectId: p.id, path, value: own(path, p.id) });
            // The same as everywhere: follow the central value rather than keep a copy
            config.setForProject(p.id, path, d.inherited === value ? null : value);
        }
    }
    central("auto.enabled", true);
    return changes;
}
