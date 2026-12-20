// Per-model thinking and effort rules for Claude, copied from Ye
// (~/ye/src/providers/anthropic/models.ts). Omitting thinking is not neutral: some
// models then don't think at all, others stream empty thinking text unless asked
// for a summary, and each model refuses a different way of turning it off.

export type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

export const ALL_EFFORTS: readonly ClaudeEffort[] = ["low", "medium", "high", "xhigh", "max"];
// xhigh arrived with Opus 4.7.
const NO_XHIGH: readonly ClaudeEffort[] = ["low", "medium", "high", "max"];

// How a model turns thinking off, for calls that don't want it:
//   disabled      — `{type:"disabled"}`
//   between_tools — Sonnet 5.5's replacement for disabled, which it rejects
//   omit          — thinking can't be turned off (Opus 5.5, Fable): leave the field
//                   out and let effort low keep it short
export type ThinkingOff = "disabled" | "between_tools" | "omit";

export interface ClaudeThinkingSpec {
    // "none": no thinking config and no effort are sent.
    readonly thinking: "adaptive" | "none";
    // Opus 4.7+ and the 5 family send empty thinking text unless asked for a summary.
    readonly summarized: boolean;
    // Effort levels the model accepts; empty means the parameter is a 400.
    readonly efforts: readonly ClaudeEffort[];
    readonly off: ThinkingOff;
}

const adaptive = (off: ThinkingOff, summarized = true, efforts: readonly ClaudeEffort[] = ALL_EFFORTS): ClaudeThinkingSpec => ({
    thinking: "adaptive",
    summarized,
    efforts,
    off,
});

// Haiku 4.5 only thinks through a fixed budget_tokens; Ye runs it without thinking.
const NO_THINKING: ClaudeThinkingSpec = { thinking: "none", summarized: false, efforts: [], off: "omit" };

const THINKING_SPECS: Readonly<Record<string, ClaudeThinkingSpec>> = {
    "claude-fable-5-2": adaptive("omit"),
    "claude-fable-5-1": adaptive("omit"),
    "claude-fable-5": adaptive("omit"),
    "claude-opus-5-5": adaptive("omit"),
    "claude-opus-5": adaptive("disabled"),
    "claude-opus-4-8": adaptive("disabled"),
    "claude-opus-4-7": adaptive("disabled"),
    // The 4.6 line summarizes by default and predates `display`.
    "claude-opus-4-6": adaptive("disabled", false, NO_XHIGH),
    "claude-sonnet-4-6": adaptive("disabled", false, NO_XHIGH),
    "claude-sonnet-5-5": adaptive("between_tools"),
    "claude-sonnet-5": adaptive("disabled"),
    "claude-haiku-5-5": adaptive("disabled"),
    "claude-haiku-4-5": NO_THINKING,
};

// A model nobody listed yet: from the 5 family on, adaptive with `omit`, the one
// off mode no 5.x model rejects.
const FUTURE_MODEL: ClaudeThinkingSpec = adaptive("omit");

interface ClaudeVersion {
    readonly family: string;
    readonly major: number;
    readonly minor: number;
}

// `claude-opus-5-5`, `claude-haiku-4-5-20251001` and dario's `claude-opus-5-5[1m]` all parse.
export const parseClaudeVersion = (model: string): ClaudeVersion | null => {
    const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(model);
    if (!m || m[1] === undefined) return null;
    return { family: m[1], major: Number(m[2]), minor: m[3] === undefined ? 0 : Number(m[3]) };
};

const baseId = (model: string): string => model.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");

export const thinkingSpecFor = (model: string): ClaudeThinkingSpec => {
    const listed = THINKING_SPECS[baseId(model)];
    if (listed) return listed;
    const v = parseClaudeVersion(model);
    if (v && (v.family === "fable" || v.major >= 5)) return FUTURE_MODEL;
    return NO_THINKING;
};

// The highest level the model accepts that doesn't exceed the one asked for.
export const clampEffort = (requested: ClaudeEffort, supported: readonly ClaudeEffort[]): ClaudeEffort | undefined => {
    for (let i = ALL_EFFORTS.indexOf(requested); i >= 0; i--) {
        const level = ALL_EFFORTS[i];
        if (level !== undefined && supported.includes(level)) return level;
    }
    return supported[0];
};

export const isClaudeEffort = (value: unknown): value is ClaudeEffort =>
    typeof value === "string" && (ALL_EFFORTS as readonly string[]).includes(value);
