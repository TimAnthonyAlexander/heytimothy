import { ALL_EFFORTS, isClaudeEffort } from "../claude/models.ts";

// Every setting there is, as data: what it's called, what it accepts, its default, and
// whether a project may override it. The settings service, the API and the settings page
// all read from here, so a new setting is one entry.

// longtext: several lines, edited in a text area
export type SettingKind = "model" | "effort" | "url" | "text" | "longtext" | "choice" | "number" | "boolean";

export const DEFAULT_BUILD_INSTRUCTIONS = [
    "- Work on your own new branch, with the name given above, in every repository you change. Commit there in clear commits. Don't push anything: the owner reviews the change first.",
    "- Never commit to, merge into, rebase or push any branch that already existed.",
    "- When you're done, switch every repository back to the branch it was on, with no uncommitted changes. Switching branches changes files on disk; that's your own checkout, not someone else's edits, so don't report it as outside changes.",
    "- Read each repository's notes (CLAUDE.md, YE.md, AGENTS.md, README) and follow its conventions.",
    "- Nothing real may happen: no emails, payments, deploys, messages or calls to production services.",
    "- Database changes must be easy to reverse: additions only, never dropping or rewriting data. Back up a local database before migrating it.",
    "- Run the typecheck and tests where they exist, and fix what you broke.",
    "- If the change turns out to be a bad idea or impossible, stop and say why instead of forcing it.",
    '- End your final summary with a part headed "How to try it": a few numbered steps the owner can follow to see the change working (what to run or open, where to look, what should happen).',
].join("\n");

/**
 * The settings page's sections, in the order people need them: working on his own first,
 * the technical ones last. `id` is the section's address (/settings/<id>), `intro` its one
 * gray sentence.
 */
export const SECTIONS = [
    { id: "on-his-own", title: "Working on his own", intro: "When Timothy may start building and dreaming by himself, and how he keeps out of your way." },
    { id: "plan", title: "Your plan", intro: "How much of your Claude plan he may use on his own, so the rest stays yours." },
    { id: "dreaming", title: "Dreaming and the freeze", intro: "Where his ideas should go, and the weekly moment you decide on them." },
    { id: "while-he-works", title: "While he works", intro: "What you see of Timothy while he's working." },
    { id: "building", title: "Building", intro: "How he builds what you said Go to: with Ye, on a branch of its own." },
    { id: "browser", title: "The browser", intro: "His own headless browser, for using your apps the way people do. It never touches your Chrome." },
    { id: "reviews", title: "Reviews", intro: "What happens to a change he built until you answer. He builds a project's next change only after that." },
    { id: "models", title: "Models", intro: "Which Claude model does each job, and how hard it thinks." },
    { id: "connection", title: "Connection", intro: "How Timothy reaches your Claude subscription." },
] as const satisfies readonly { id: string; title: string; intro: string }[];

export type SectionId = (typeof SECTIONS)[number]["id"];

export interface SettingDef {
    readonly path: string;
    readonly section: SectionId;
    // A small heading inside the section that this setting and the ones after it sit under
    readonly part?: string;
    readonly label: string;
    readonly description: string;
    readonly kind: SettingKind;
    readonly default: string | number | boolean;
    // Settings a single project may set differently from the central value
    readonly perProject: boolean;
    // What the page offers; for a model, a suggestion list (any Claude id is accepted)
    readonly options?: readonly string[];
    // How each option reads on the page ("weekdays" as "Weekdays")
    readonly optionLabels?: Readonly<Record<string, string>>;
    readonly min?: number;
    readonly max?: number;
    // What a number counts, after it on the page: "hours", "%"
    readonly unit?: string;
    // An empty value means "the same as this other setting", shown as `followsLabel`
    readonly follows?: string;
    readonly followsLabel?: string;
    // Kept for the file and the API, but nothing uses it anymore: not shown on the page
    readonly hidden?: boolean;
}

export const CLAUDE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5", "claude-sonnet-5", "claude-fable-5-2"] as const;

const EFFORT_LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

export const SETTINGS: readonly SettingDef[] = [
    {
        path: "auto.enabled",
        section: "on-his-own",
        label: "Work on his own",
        description: "Timothy builds and dreams by himself inside his hours, in projects you're not working in. Off, he works only when you start him.",
        kind: "boolean",
        default: false,
        perProject: false,
    },
    {
        path: "auto.fromHour",
        section: "on-his-own",
        label: "From",
        description: "The hour his hours begin. From 10 PM until 7 AM means nights.",
        kind: "number",
        min: 0,
        max: 23,
        default: 0,
        perProject: false,
    },
    {
        path: "auto.toHour",
        section: "on-his-own",
        label: "Until",
        description: "The hour after which he starts nothing new. From midnight until midnight is any time.",
        kind: "number",
        min: 0,
        max: 24,
        default: 24,
        perProject: false,
    },
    {
        path: "auto.days",
        section: "on-his-own",
        label: "Days",
        description: "The days he may start on his own. A night belongs to the day it began.",
        kind: "choice",
        options: ["every_day", "weekdays", "weekends"],
        optionLabels: { every_day: "Every day", weekdays: "Weekdays", weekends: "Weekends" },
        default: "every_day",
        perProject: false,
    },
    {
        path: "auto.daytime",
        section: "on-his-own",
        label: "By day too",
        description: "Whether he may also start between 8 AM and 10 PM. Off, he works here only at night: for a project that's yours by day.",
        kind: "boolean",
        default: true,
        perProject: true,
    },
    {
        path: "auto.daytimeCap",
        section: "on-his-own",
        label: "Daytime limit",
        description: "At most this many builds and dreams he starts himself between 8 AM and 10 PM. Nights have no limit, and what you start doesn't count.",
        kind: "number",
        min: 0,
        max: 50,
        unit: "a day",
        default: 3,
        perProject: false,
    },
    {
        path: "auto.batteryStart",
        section: "on-his-own",
        label: "Start on battery from",
        description: "On battery he starts something only at this level or above. On power, always.",
        kind: "number",
        min: 0,
        max: 100,
        unit: "%",
        default: 60,
        perProject: false,
    },
    {
        path: "auto.batteryStop",
        section: "on-his-own",
        label: "Stop on battery at",
        description: "On battery he finishes what he's doing and starts nothing more at this level.",
        kind: "number",
        min: 0,
        max: 100,
        unit: "%",
        default: 30,
        perProject: false,
    },
    {
        path: "auto.allowed",
        section: "on-his-own",
        part: "Staying out of your way",
        label: "Allowed to start",
        description: "Whether he may start work in a project by himself. Off in one project's settings keeps him out of just that one.",
        kind: "boolean",
        default: true,
        perProject: true,
    },
    {
        path: "auto.activeHours",
        section: "on-his-own",
        label: "Stays out for",
        description: "How long he keeps out of a project after your last sign of work there: a commit, a branch switch, a saved file, or opening it in your browser. Uncommitted changes always keep him out.",
        kind: "number",
        min: 0,
        max: 48,
        unit: "hours",
        default: 2,
        perProject: true,
    },
    {
        path: "auto.staleAfterHours",
        section: "on-his-own",
        label: "Changes count as old after",
        description: "How old your uncommitted changes must be before he asks whether you're still on them.",
        kind: "number",
        min: 1,
        max: 2160,
        unit: "hours",
        default: 24,
        perProject: true,
    },
    {
        path: "auto.oldChanges",
        section: "on-his-own",
        label: "Old uncommitted changes",
        description: "Ask me: he asks whether he may set them aside to work there. Never touch: he leaves the project alone while they're there.",
        kind: "choice",
        options: ["ask", "never_touch"],
        optionLabels: { ask: "Ask me", never_touch: "Never touch" },
        default: "ask",
        perProject: true,
    },
    {
        path: "usage.dayFiveHour",
        section: "plan",
        part: "Your 5-hour window",
        label: "By day, up to",
        description: "Between 8 AM and 10 PM he starts nothing on his own once this much of the window is used, and waits for it to reset. What you start isn't held back.",
        kind: "number",
        min: 0,
        max: 100,
        unit: "%",
        default: 70,
        perProject: false,
    },
    {
        path: "usage.nightFiveHour",
        section: "plan",
        label: "At night, up to",
        description: "The same at night, when you're less likely to need the window. 100% means no limit.",
        kind: "number",
        min: 0,
        max: 100,
        unit: "%",
        default: 90,
        perProject: false,
    },
    {
        path: "usage.week",
        section: "plan",
        part: "Your week",
        label: "This week, up to",
        description: "Past this much of your weekly window he starts nothing on his own until it resets, so the rest of your week stays yours.",
        kind: "number",
        min: 0,
        max: 100,
        unit: "%",
        default: 85,
        perProject: false,
    },
    {
        path: "usage.leftover",
        section: "plan",
        label: "Use what's left before a reset",
        description: "When the 5-hour window resets within the hour under half used, or the week within a day under 60%, he may dream early and go one past the daytime limit, inside his hours.",
        kind: "boolean",
        default: true,
        perProject: false,
    },
    {
        path: "budget.millionsPerDay",
        section: "plan",
        part: "Per project",
        label: "Daily budget",
        description: "Tokens he may use on his own in a project each day: builds, dreams and summaries he started. Cache reads count a tenth. Past it, he waits until tomorrow. 0 is no budget.",
        kind: "number",
        min: 0,
        max: 1000,
        unit: "million tokens",
        default: 0,
        perProject: true,
    },
    {
        path: "dream.direction",
        section: "dreaming",
        label: "Direction",
        description: "Where you'd like his ideas to go, in your words, like \"try more subscription stuff\". Empty: wherever the code leads.",
        kind: "text",
        default: "",
        perProject: true,
    },
    {
        path: "auto.dreamEveryHours",
        section: "dreaming",
        label: "Dreams again after",
        description: "How long after a dream about a project before he dreams about it again on his own.",
        kind: "number",
        min: 1,
        max: 720,
        unit: "hours",
        default: 24,
        perProject: true,
    },
    {
        path: "freeze.bar",
        section: "dreaming",
        part: "The weekly freeze",
        label: "The bar",
        description: "What he may go ahead with when you don't decide. Anything above it waits for your yes.",
        kind: "choice",
        options: ["nothing", "minor_fixes", "small_features", "anything"],
        optionLabels: { nothing: "Nothing", minor_fixes: "Only minor fixes", small_features: "Small fixes and features", anything: "Anything but business" },
        default: "minor_fixes",
        perProject: true,
    },
    {
        path: "freeze.weekday",
        section: "dreaming",
        label: "Freeze day",
        description: "The day the weekly freeze opens. Nothing new starts while it's open.",
        kind: "choice",
        options: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
        optionLabels: { monday: "Monday", tuesday: "Tuesday", wednesday: "Wednesday", thursday: "Thursday", friday: "Friday", saturday: "Saturday", sunday: "Sunday" },
        default: "sunday",
        perProject: false,
    },
    {
        path: "freeze.hour",
        section: "dreaming",
        label: "Freeze time",
        description: "The hour it opens, in this computer's time zone.",
        kind: "number",
        min: 0,
        max: 23,
        default: 18,
        perProject: false,
    },
    {
        path: "freeze.autoCloseHours",
        section: "dreaming",
        label: "Closes by itself after",
        description: "If you don't close it, it closes after this long, and the bar decides what you left open.",
        kind: "number",
        min: 1,
        max: 168,
        unit: "hours",
        default: 24,
        perProject: false,
    },
    {
        path: "widget.enabled",
        section: "while-he-works",
        label: "Show the widget",
        description: "A small window at the top right of your screen while Timothy works, with Pause. Hiding it there lasts until he stops; this turns it off for good.",
        kind: "boolean",
        default: true,
        perProject: false,
    },
    {
        path: "build.branchName",
        section: "building",
        label: "Branch name",
        description: "The branch he builds each idea on. {id} is the idea's number, {title} its title in lower-case-with-dashes.",
        kind: "text",
        default: "timothy/{id}-{title}",
        perProject: true,
    },
    {
        path: "build.maxMinutes",
        section: "building",
        label: "Longest build",
        description: "A build running longer is stopped. Its work so far stays on its branch.",
        kind: "number",
        min: 5,
        max: 600,
        unit: "minutes",
        default: 90,
        perProject: true,
    },
    {
        path: "build.quietMinutes",
        section: "building",
        label: "Leave it alone for",
        description: "Minutes after your last commit or branch switch in a project before Timothy may build there.",
        kind: "number",
        min: 0,
        max: 1440,
        unit: "minutes",
        default: 30,
        perProject: true,
        hidden: true,
    },
    {
        path: "build.instructions",
        section: "building",
        label: "Build instructions",
        description: "What the builder is told about working in your projects: branches, git, tests, what's off limits.",
        kind: "longtext",
        default: DEFAULT_BUILD_INSTRUCTIONS,
        perProject: true,
    },
    {
        path: "browser.enabled",
        section: "browser",
        label: "Use a browser",
        description: "Ye gets a browser of its own when it builds or tries your app: headless, with nothing saved. It needs Node (npx) and Google Chrome on this Mac.",
        kind: "boolean",
        default: true,
        perProject: false,
    },
    {
        path: "dream.tryIts",
        section: "browser",
        label: "Tries per dream",
        description: "How often a dreamer may have your app used in the browser before it comes up with ideas: start it, click through it, report what's broken or confusing. Each try is a run of Ye and takes a few minutes. 0: he only reads the code.",
        kind: "number",
        min: 0,
        max: 3,
        unit: "a dream",
        default: 1,
        perProject: true,
    },
    {
        path: "build.screenshots",
        section: "browser",
        label: "Screenshots of each change",
        description: "After building something you can see, he takes a few screenshots of it, for the review and the weekly presentation.",
        kind: "boolean",
        default: true,
        perProject: true,
    },
    {
        path: "review.autoApproveHours",
        section: "reviews",
        label: "Approve by itself after",
        description:
            "When a change waits this long without your answer, it's approved and merged, so he can go on with the next one without you. Never for a change with problems. 0 is off: it waits for you.",
        kind: "number",
        min: 0,
        max: 720,
        unit: "hours",
        default: 0,
        perProject: true,
    },
    {
        path: "review.pushOnApprove",
        section: "reviews",
        part: "Pushing",
        label: "Push what you approve",
        description: "After merging a change you approved, he pushes the branch it went into. Off: it stays on this computer until you push.",
        kind: "boolean",
        default: false,
        perProject: true,
    },
    {
        path: "review.pushAuto",
        section: "reviews",
        label: "Push what's approved by itself",
        description: "The same for a change approved after the hours above, without you. Off: nothing goes out that you didn't approve by hand.",
        kind: "boolean",
        default: false,
        perProject: true,
    },
    {
        path: "models.dreamer.model",
        section: "models",
        label: "Dreamer model",
        description: "Reads a project and comes up with ideas.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-opus-5-5",
        perProject: true,
    },
    {
        path: "models.dreamer.effort",
        section: "models",
        label: "Dreamer effort",
        description: "How hard the dreamer thinks. Higher is better and uses more of your plan.",
        kind: "effort",
        options: ALL_EFFORTS,
        optionLabels: EFFORT_LABELS,
        default: "high",
        perProject: true,
    },
    {
        path: "models.implementor.model",
        section: "models",
        label: "Builder model",
        description: "Builds what you said Go to, with Ye, on its own branch.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-opus-5-5",
        perProject: true,
    },
    {
        path: "models.implementor.effort",
        section: "models",
        label: "Builder effort",
        description: "How hard the builder thinks.",
        kind: "effort",
        options: ALL_EFFORTS,
        optionLabels: EFFORT_LABELS,
        default: "high",
        perProject: true,
    },
    {
        path: "models.tester.model",
        section: "models",
        label: "Tester model",
        description: "Uses your app in the browser for the dreamer, with Ye, and says what it saw.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-sonnet-5-5",
        perProject: true,
    },
    {
        path: "models.tester.effort",
        section: "models",
        label: "Tester effort",
        description: "How hard the tester thinks.",
        kind: "effort",
        options: ALL_EFFORTS,
        optionLabels: EFFORT_LABELS,
        default: "medium",
        perProject: true,
    },
    {
        path: "models.talk.model",
        section: "models",
        label: "Talk model",
        description: "Answers you in Talk to Timothy.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-opus-5-5",
        perProject: false,
    },
    {
        path: "models.talk.effort",
        section: "models",
        label: "Talk effort",
        description: "How hard Timothy thinks before he answers you.",
        kind: "effort",
        options: ALL_EFFORTS,
        optionLabels: EFFORT_LABELS,
        default: "high",
        perProject: false,
    },
    {
        path: "models.summary.model",
        section: "models",
        label: "Summary model",
        description: "Writes what each project is, from its notes, README and manifest, so Timothy knows your projects, and the words of the weekly presentation. Short, small jobs.",
        kind: "model",
        options: ["", ...CLAUDE_MODELS],
        default: "",
        follows: "models.dreamer.model",
        followsLabel: "Same as the dreamer",
        perProject: true,
    },
    {
        path: "models.summary.effort",
        section: "models",
        label: "Summary effort",
        description: "How hard the summary model thinks.",
        kind: "effort",
        options: ALL_EFFORTS,
        optionLabels: EFFORT_LABELS,
        default: "low",
        perProject: true,
    },
    {
        path: "models.chores.model",
        section: "models",
        label: "Chores model",
        description: "Small git jobs with Ye: putting your set-aside changes back, merging a change you approved when it merges cleanly (the builder model does it when it doesn't), deleting a branch.",
        kind: "model",
        options: CLAUDE_MODELS,
        default: "claude-haiku-5-5",
        perProject: true,
    },
    {
        path: "models.chores.effort",
        section: "models",
        label: "Chores effort",
        description: "How hard the chores model thinks.",
        kind: "effort",
        options: ALL_EFFORTS,
        optionLabels: EFFORT_LABELS,
        default: "low",
        perProject: true,
    },
    {
        path: "dario.baseUrl",
        section: "connection",
        label: "dario address",
        description: "Where dario, the proxy for your Claude subscription, listens.",
        kind: "url",
        default: "http://localhost:3456",
        perProject: false,
    },
];

const BY_PATH = new Map(SETTINGS.map((s) => [s.path, s]));

export const settingDef = (path: string): SettingDef | undefined => BY_PATH.get(path);

/** A section's title ("Working on his own") */
export const sectionTitle = (id: SectionId): string => SECTIONS.find((s) => s.id === id)!.title;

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
