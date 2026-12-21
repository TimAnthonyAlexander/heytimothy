import { ALL_EFFORTS, isClaudeEffort } from "../claude/models.ts";

// Every setting there is, as data: what it's called, what it accepts, its default, and
// whether a project may override it. The settings service, the API and the settings page
// all read from here, so a new setting is one entry.

// longtext: several lines, edited in a text area
export type SettingKind = "model" | "effort" | "url" | "text" | "longtext" | "choice" | "number" | "boolean";

export const DEFAULT_BUILD_INSTRUCTIONS = [
    "- Work on your own new branch, with the name given above, in every repository you change. Commit there in clear commits and push that branch.",
    "- Never commit to, merge into, rebase or push any branch that already existed.",
    "- When you're done, switch every repository back to the branch it was on, with no uncommitted changes.",
    "- Read each repository's notes (CLAUDE.md, YE.md, AGENTS.md, README) and follow its conventions.",
    "- Nothing real may happen: no emails, payments, deploys, messages or calls to production services.",
    "- Database changes must be easy to reverse: additions only, never dropping or rewriting data. Back up a local database before migrating it.",
    "- Run the typecheck and tests where they exist, and fix what you broke.",
    "- If the change turns out to be a bad idea or impossible, stop and say why instead of forcing it.",
].join("\n");

export interface SettingDef {
    readonly path: string;
    readonly group: string;
    readonly label: string;
    readonly description: string;
    readonly kind: SettingKind;
    readonly default: string | number | boolean;
    // Settings a single project may set differently from the central value
    readonly perProject: boolean;
    // What the page offers; for a model, a suggestion list (any Claude id is accepted)
    readonly options?: readonly string[];
    readonly min?: number;
    readonly max?: number;
    // An empty value means "the same as this other setting", shown as `followsLabel`
    readonly follows?: string;
    readonly followsLabel?: string;
}

export const CLAUDE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5", "claude-sonnet-5", "claude-fable-5-2"] as const;

export const SETTINGS: readonly SettingDef[] = [
    {
        path: "auto.enabled",
        group: "Working on his own",
        label: "Work on his own",
        description: "Timothy starts building and dreaming by himself at the hours below, in projects you're not working in. Off: only when you start him.",
        kind: "boolean",
        default: false,
        perProject: false,
    },
    {
        path: "auto.allowed",
        group: "Working on his own",
        label: "Allowed to start here",
        description: "Whether Timothy may start work in a project by himself. Turn it off in a project's settings to keep him out of that one.",
        kind: "boolean",
        default: true,
        perProject: true,
    },
    {
        path: "auto.daytime",
        group: "Working on his own",
        label: "By day too",
        description: "Whether he may also start here on his own between 8 AM and 10 PM. Off: only at night, for a project that's yours day to day.",
        kind: "boolean",
        default: true,
        perProject: true,
    },
    {
        path: "auto.days",
        group: "Working on his own",
        label: "Days",
        description: "The days he may start on his own. A night belongs to the day it began.",
        kind: "choice",
        options: ["every_day", "weekdays", "weekends"],
        default: "every_day",
        perProject: false,
    },
    {
        path: "auto.fromHour",
        group: "Working on his own",
        label: "From",
        description: "The hour he may start from, 0 to 23. From 22 until 7 means nights only.",
        kind: "number",
        min: 0,
        max: 23,
        default: 0,
        perProject: false,
    },
    {
        path: "auto.toHour",
        group: "Working on his own",
        label: "Until",
        description: "The hour he starts nothing new after, 0 to 24. From 0 until 24 is any time.",
        kind: "number",
        min: 0,
        max: 24,
        default: 24,
        perProject: false,
    },
    {
        path: "auto.daytimeCap",
        group: "Working on his own",
        label: "Daytime limit",
        description: "At most this many builds and dreams a day that he starts on his own between 8 AM and 10 PM. Nights have no limit, and what you start yourself doesn't count.",
        kind: "number",
        min: 0,
        max: 50,
        default: 3,
        perProject: false,
    },
    {
        path: "auto.batteryStart",
        group: "Working on his own",
        label: "Start on battery from",
        description: "On battery he starts only at or above this percent. On power, always.",
        kind: "number",
        min: 0,
        max: 100,
        default: 60,
        perProject: false,
    },
    {
        path: "auto.batteryStop",
        group: "Working on his own",
        label: "Stop on battery at",
        description: "On battery he finishes what he's doing and stops at this percent.",
        kind: "number",
        min: 0,
        max: 100,
        default: 30,
        perProject: false,
    },
    {
        path: "auto.activeHours",
        group: "Working on his own",
        label: "Stays out for",
        description: "Hours after your last sign of work in a project before he starts there on his own: a commit, a branch switch, a saved file, or opening it in your browser. Uncommitted changes always keep him out.",
        kind: "number",
        min: 0,
        max: 48,
        default: 2,
        perProject: true,
    },
    {
        path: "auto.dreamEveryHours",
        group: "Working on his own",
        label: "Dreams again after",
        description: "Hours after a dream about a project before he dreams about it again on his own.",
        kind: "number",
        min: 1,
        max: 720,
        default: 24,
        perProject: true,
    },
    {
        path: "auto.staleAfterHours",
        group: "Working on his own",
        label: "Changes count as old after",
        description: "Hours since the newest change in your uncommitted work before Timothy asks whether you're still working on it, when it keeps him out of a project.",
        kind: "number",
        min: 1,
        max: 2160,
        default: 24,
        perProject: true,
    },
    {
        path: "auto.oldChanges",
        group: "Working on his own",
        label: "Old uncommitted changes",
        description: "Ask: he asks whether he may set them aside to work there. Never touch: he leaves the project alone while they're there.",
        kind: "choice",
        options: ["ask", "never_touch"],
        default: "ask",
        perProject: true,
    },
    {
        path: "usage.dayFiveHour",
        group: "Your plan",
        label: "By day, up to",
        description: "Percent of your 5-hour window, as dario reads it, above which he starts nothing on his own between 8 AM and 10 PM. He waits for the window to reset. What you start yourself isn't held back.",
        kind: "number",
        min: 0,
        max: 100,
        default: 70,
        perProject: false,
    },
    {
        path: "usage.nightFiveHour",
        group: "Your plan",
        label: "At night, up to",
        description: "The same at night, when you're less likely to need the window yourself. 100: no limit at night.",
        kind: "number",
        min: 0,
        max: 100,
        default: 90,
        perProject: false,
    },
    {
        path: "usage.week",
        group: "Your plan",
        label: "Weekly, up to",
        description: "Percent of your weekly window above which he starts nothing on his own until it resets, so the rest of your week stays yours.",
        kind: "number",
        min: 0,
        max: 100,
        default: 85,
        perProject: false,
    },
    {
        path: "usage.leftover",
        group: "Your plan",
        label: "Use what's left before a reset",
        description: "When a window resets soon with plenty unused (the 5-hour one within the hour and under half used, or the week within a day and under 60%), he may dream about a project early (half the wait is enough) and go one past the daytime limit, inside his hours.",
        kind: "boolean",
        default: true,
        perProject: false,
    },
    {
        path: "budget.millionsPerDay",
        group: "Your plan",
        label: "Daily budget",
        description: "Million tokens a day he may use on his own for a project (builds, dreams and summaries he started himself; reads from the prompt cache count a tenth). Over it, he does nothing more there on his own until tomorrow. 0: no budget.",
        kind: "number",
        min: 0,
        max: 1000,
        default: 0,
        perProject: true,
    },
    {
        path: "widget.enabled",
        group: "While he works",
        label: "Show the widget",
        description: "A small window at the top right of your screen while Timothy works, with Pause. Hiding it lasts until he stops; this turns it off for good.",
        kind: "boolean",
        default: true,
        perProject: false,
    },
    {
        path: "dream.direction",
        group: "Dreaming",
        label: "Direction",
        description: "Where you'd like his ideas to go, in your words, like \"try more subscription stuff\". Empty: wherever the code leads.",
        kind: "text",
        default: "",
        perProject: true,
    },
    {
        path: "models.dreamer.model",
        group: "Models",
        label: "Dreamer model",
        description: "Reads a project and comes up with ideas.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-opus-5-5",
        perProject: true,
    },
    {
        path: "models.dreamer.effort",
        group: "Models",
        label: "Dreamer effort",
        description: "How hard the dreamer thinks. Higher is better and uses more of your plan.",
        kind: "effort",
        options: ALL_EFFORTS,
        default: "high",
        perProject: true,
    },
    {
        path: "models.summary.model",
        group: "Models",
        label: "Summary model",
        description: "Writes what each project is, from its notes, README and manifest, so Timothy knows your projects. A short, small job.",
        kind: "model",
        options: ["", ...CLAUDE_MODELS],
        default: "",
        follows: "models.dreamer.model",
        followsLabel: "Same as the dreamer",
        perProject: true,
    },
    {
        path: "models.summary.effort",
        group: "Models",
        label: "Summary effort",
        description: "How hard the summary model thinks.",
        kind: "effort",
        options: ALL_EFFORTS,
        default: "low",
        perProject: true,
    },
    {
        path: "models.talk.model",
        group: "Models",
        label: "Talk model",
        description: "Answers you in Talk to Timothy.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-opus-5-5",
        perProject: false,
    },
    {
        path: "models.talk.effort",
        group: "Models",
        label: "Talk effort",
        description: "How hard Timothy thinks before he answers you.",
        kind: "effort",
        options: ALL_EFFORTS,
        default: "high",
        perProject: false,
    },
    {
        path: "models.implementor.model",
        group: "Models",
        label: "Builder model",
        description: "Builds what you said Go to, with Ye, on its own branch.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-opus-5-5",
        perProject: true,
    },
    {
        path: "models.implementor.effort",
        group: "Models",
        label: "Builder effort",
        description: "How hard the builder thinks.",
        kind: "effort",
        options: ALL_EFFORTS,
        default: "high",
        perProject: true,
    },
    {
        path: "models.chores.model",
        group: "Models",
        label: "Chores model",
        description: "Small git jobs with Ye, like putting your set-aside changes back.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-haiku-5-5",
        perProject: true,
    },
    {
        path: "models.chores.effort",
        group: "Models",
        label: "Chores effort",
        description: "How hard the chores model thinks.",
        kind: "effort",
        options: ALL_EFFORTS,
        default: "low",
        perProject: true,
    },
    {
        path: "build.branchName",
        group: "Building",
        label: "Branch name",
        description: "The branch Timothy builds on. {id} is the proposal's number, {title} its title in lower-case-with-dashes.",
        kind: "text",
        default: "timothy/{id}-{title}",
        perProject: true,
    },
    {
        path: "build.instructions",
        group: "Building",
        label: "Build instructions",
        description: "What the builder is told about how to work in your projects: branches, git, tests, what's off limits.",
        kind: "longtext",
        default: DEFAULT_BUILD_INSTRUCTIONS,
        perProject: true,
    },
    {
        path: "build.quietMinutes",
        group: "Building",
        label: "Leave it alone for",
        description: "Minutes after your last commit or branch switch in a project before Timothy may build there.",
        kind: "number",
        min: 0,
        max: 1440,
        default: 30,
        perProject: true,
    },
    {
        path: "build.maxMinutes",
        group: "Building",
        label: "Longest build",
        description: "Minutes a build may run before it's stopped. Its work so far stays on its branch.",
        kind: "number",
        min: 5,
        max: 600,
        default: 90,
        perProject: true,
    },
    {
        path: "freeze.weekday",
        group: "Weekly freeze",
        label: "Freeze day",
        description: "The day the weekly freeze opens. Nothing new starts while it's open.",
        kind: "choice",
        options: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
        default: "sunday",
        perProject: false,
    },
    {
        path: "freeze.hour",
        group: "Weekly freeze",
        label: "Freeze time",
        description: "The hour it opens, 0 to 23, in this computer's time zone.",
        kind: "number",
        min: 0,
        max: 23,
        default: 18,
        perProject: false,
    },
    {
        path: "freeze.autoCloseHours",
        group: "Weekly freeze",
        label: "Closes by itself after",
        description: "Hours until an open freeze closes without you. Then the bar decides what you left open.",
        kind: "number",
        min: 1,
        max: 168,
        default: 24,
        perProject: false,
    },
    {
        path: "freeze.bar",
        group: "Weekly freeze",
        label: "The bar",
        description: "What Timothy may go ahead with when you don't decide. Anything above it waits for your yes.",
        kind: "choice",
        options: ["nothing", "minor_fixes", "small_features", "anything"],
        default: "minor_fixes",
        perProject: true,
    },
    {
        path: "dario.baseUrl",
        group: "Connection",
        label: "dario address",
        description: "Where the dario proxy for your Claude subscription listens.",
        kind: "url",
        default: "http://localhost:3456",
        perProject: false,
    },
];

const BY_PATH = new Map(SETTINGS.map((s) => [s.path, s]));

export const settingDef = (path: string): SettingDef | undefined => BY_PATH.get(path);

export type SettingValue = string | number | boolean;

/** The value if `def` accepts it, else a message saying what it accepts */
export function checkValue(def: SettingDef, value: unknown): { ok: true; value: SettingValue } | { ok: false; error: string } {
    switch (def.kind) {
        case "model":
            // Any Claude id dario serves; the list in CLAUDE_MODELS is only what the page offers
            if (value === "" && def.follows) return { ok: true, value };
            return typeof value === "string" && /^claude-[a-z0-9-]+(\[[a-z0-9]+\])?$/.test(value)
                ? { ok: true, value }
                : { ok: false, error: "a Claude model id like claude-opus-5-5" };
        case "effort":
            return isClaudeEffort(value) ? { ok: true, value } : { ok: false, error: `one of ${ALL_EFFORTS.join(", ")}` };
        case "url": {
            if (typeof value !== "string") return { ok: false, error: "an http(s) address" };
            try {
                const u = new URL(value);
                if (u.protocol === "http:" || u.protocol === "https:") return { ok: true, value: value.replace(/\/+$/, "") };
            } catch {
                // falls through
            }
            return { ok: false, error: "an http(s) address" };
        }
        case "text":
            return typeof value === "string" && value.length <= 2000 ? { ok: true, value } : { ok: false, error: "text up to 2000 characters" };
        case "longtext":
            return typeof value === "string" && value.length <= 20_000 ? { ok: true, value } : { ok: false, error: "text up to 20,000 characters" };
        case "choice":
            return typeof value === "string" && def.options?.includes(value) ? { ok: true, value } : { ok: false, error: `one of ${def.options?.join(", ")}` };
        case "number":
            return typeof value === "number" && Number.isFinite(value) && (def.min === undefined || value >= def.min) && (def.max === undefined || value <= def.max)
                ? { ok: true, value }
                : { ok: false, error: `a number${def.min !== undefined ? ` from ${def.min}` : ""}${def.max !== undefined ? ` to ${def.max}` : ""}` };
        case "boolean":
            return typeof value === "boolean" ? { ok: true, value } : { ok: false, error: "true or false" };
    }
}
