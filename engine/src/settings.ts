import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export interface Settings {
    readonly dario: {
        readonly baseUrl: string;
    };
    readonly models: {
        // One focused call with a short prompt (Talk for now).
        readonly thin: string;
        // Reads a project with tools and proposes ideas. Calls run without thinking,
        // which Sonnet 5.5 refuses: a model there needs `thinking: disabled` support.
        readonly dreamer: string;
    };
}

export const DEFAULT_SETTINGS: Settings = {
    dario: { baseUrl: "http://localhost:3456" },
    models: { thin: "claude-haiku-5-5", dreamer: "claude-haiku-5-5" },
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
