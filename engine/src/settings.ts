import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { isClaudeEffort, type ClaudeEffort } from "./claude/models.ts";

export interface ModelChoice {
    readonly model: string;
    readonly effort: ClaudeEffort;
}

export interface Settings {
    readonly dario: {
        readonly baseUrl: string;
    };
    // Which model each role runs on, and how hard it thinks.
    readonly models: {
        readonly talk: ModelChoice;
        readonly dreamer: ModelChoice;
    };
}

export const DEFAULT_SETTINGS: Settings = {
    dario: { baseUrl: "http://localhost:3456" },
    models: {
        talk: { model: "claude-opus-5-5", effort: "high" },
        dreamer: { model: "claude-opus-5-5", effort: "high" },
    },
};

type Plain = Record<string, unknown>;

const isPlain = (v: unknown): v is Plain => typeof v === "object" && v !== null && !Array.isArray(v);

// Only keys the defaults know are taken, and only with the defaults' type: a
// hand-edited file can't smuggle in a shape the engine doesn't expect.
const mergeKnown = (defaults: Plain, given: unknown): Plain => {
    if (!isPlain(given)) return defaults;
    const out: Plain = {};
    for (const [key, value] of Object.entries(defaults)) {
        const candidate = given[key];
        if (isPlain(value)) out[key] = mergeKnown(value, candidate);
        else if (key === "effort") out[key] = isClaudeEffort(candidate) ? candidate : value;
        else out[key] = typeof candidate === typeof value ? candidate : value;
    }
    return out;
};

export class SettingsError extends Error {}

// The file holds only what the user changed; everything else is the default.
// Nothing is written back, so a changed default reaches every user.
export const loadSettings = (file: string): Settings => {
    mkdirSync(dirname(file), { recursive: true });
    if (!existsSync(file)) return DEFAULT_SETTINGS;
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
        throw new SettingsError(`${file} is not valid JSON: ${(e as Error).message}`);
    }
    return mergeKnown(DEFAULT_SETTINGS as unknown as Plain, parsed) as unknown as Settings;
};
