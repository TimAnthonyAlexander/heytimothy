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
}

export const CLAUDE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5", "claude-sonnet-5", "claude-fable-5-2"] as const;

export const SETTINGS: readonly SettingDef[] = [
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
