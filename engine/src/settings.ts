import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ClaudeEffort } from "./claude/models.ts";
import { checkValue, settingDef, SETTINGS, type SettingDef, type SettingValue } from "./config/registry.ts";
import type { Store } from "./store.ts";

// Three layers, later wins: the default in code (config/registry.ts), the central value
// in settings.json, and a project's own value in the database. Only what differs from
// the layer below is stored, so a changed default reaches everyone who never changed it.

export interface ModelChoice {
    readonly model: string;
    readonly effort: ClaudeEffort;
}

export interface Settings {
    readonly auto: {
        readonly enabled: boolean;
        readonly allowed: boolean;
        readonly daytime: boolean;
        readonly days: string;
        readonly fromHour: number;
        readonly toHour: number;
        readonly daytimeCap: number;
        readonly batteryStart: number;
        readonly batteryStop: number;
        readonly activeHours: number;
        readonly dreamEveryHours: number;
        readonly staleAfterHours: number;
        readonly oldChanges: "ask" | "never_touch";
    };
    readonly usage: { readonly dayFiveHour: number; readonly nightFiveHour: number; readonly week: number; readonly leftover: boolean };
    readonly budget: { readonly millionsPerDay: number };
    readonly widget: { readonly enabled: boolean };
    readonly dream: { readonly direction: string; readonly tryIts: number };
    readonly browser: { readonly enabled: boolean };
    readonly dario: { readonly baseUrl: string };
    readonly models: {
        readonly talk: ModelChoice;
        readonly dreamer: ModelChoice;
        readonly summary: ModelChoice;
        readonly implementor: ModelChoice;
        readonly chores: ModelChoice;
        readonly tester: ModelChoice;
    };
    readonly build: { readonly branchName: string; readonly instructions: string; readonly quietMinutes: number; readonly maxMinutes: number; readonly screenshots: boolean };
    readonly review: { readonly autoApproveHours: number; readonly pushOnApprove: boolean; readonly pushAuto: boolean };
    readonly freeze: {
        readonly weekday: string;
        readonly hour: number;
        readonly autoCloseHours: number;
        readonly bar: string;
    };
}

export type Origin = "default" | "central" | "project";

export interface DescribedSetting extends SettingDef {
    readonly value: SettingValue;
    readonly origin: Origin;
    // What the project would get without its own value (project view only)
    readonly inherited?: SettingValue;
}

export class SettingsError extends Error {}

const AUTO_SET_UP = "auto.setUp";

type Flat = Record<string, SettingValue>;

const flatten = (obj: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> => {
    if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return out;
    for (const [k, v] of Object.entries(obj)) {
        const path = prefix ? `${prefix}.${k}` : k;
        if (typeof v === "object" && v !== null && !Array.isArray(v)) flatten(v, path, out);
        else out[path] = v;
    }
    return out;
};

const nest = (flat: Flat): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [path, value] of Object.entries(flat)) {
        const keys = path.split(".");
        let node = out;
        for (const k of keys.slice(0, -1)) node = (node[k] ??= {}) as Record<string, unknown>;
        node[keys.at(-1)!] = value;
    }
    return out;
};

// Unknown keys and invalid values in the file are ignored, not fatal: it's hand-editable.
const known = (raw: Record<string, unknown>): Flat => {
    const out: Flat = {};
    for (const [path, value] of Object.entries(raw)) {
        const def = settingDef(path);
        const checked = def && checkValue(def, value);
        if (checked?.ok) out[path] = checked.value;
    }
    return out;
};

export class SettingsService {
    private central: Flat;

    constructor(
        private readonly file: string,
        private readonly store: Store,
    ) {
        mkdirSync(dirname(file), { recursive: true });
        this.central = this.readFile();
    }

    private readFile(): Flat {
        if (!existsSync(this.file)) return {};
        try {
            return known(flatten(JSON.parse(readFileSync(this.file, "utf8"))));
        } catch (e) {
            throw new SettingsError(`${this.file} is not valid JSON: ${(e as Error).message}`);
        }
    }

    private resolve(def: SettingDef, projectId?: number): { value: SettingValue; origin: Origin; inherited: SettingValue } {
        const inherited = this.central[def.path] ?? def.default;
        const inheritedOrigin: Origin = def.path in this.central ? "central" : "default";
        if (projectId !== undefined && def.perProject) {
            const own = this.store.projectSettings(projectId)[def.path];
            const checked = own !== undefined ? checkValue(def, own) : undefined;
            if (checked?.ok) return { value: checked.value, origin: "project", inherited };
        }
        return { value: inherited, origin: inheritedOrigin, inherited };
    }

    /** The settings code runs with, for the whole app or for one project */
    effective(projectId?: number): Settings {
        const flat: Flat = {};
        for (const def of SETTINGS) flat[def.path] = this.resolve(def, projectId).value;
        // Empty means "the same as": code gets the other setting's value
        for (const def of SETTINGS) if (def.follows && flat[def.path] === "") flat[def.path] = flat[def.follows]!;
        return nest(flat) as unknown as Settings;
    }

    /** Every setting with its value and where it came from; for a project, only those it may override */
    describe(projectId?: number): DescribedSetting[] {
        return SETTINGS.filter((def) => projectId === undefined || def.perProject).map((def) => {
            const { value, origin, inherited } = this.resolve(def, projectId);
            return { ...def, value, origin, ...(projectId !== undefined ? { inherited } : {}) };
        });
    }

    /** Sets a central value; null goes back to the default */
    setCentral(path: string, value: unknown): void {
        const def = settingDef(path);
        if (!def) throw new SettingsError(`unknown_setting`);
        const next = { ...this.central };
        if (value === null || value === def.default) delete next[path];
        else {
            const checked = checkValue(def, value);
            if (!checked.ok) throw new SettingsError(`${path} must be ${checked.error}`);
            next[path] = checked.value;
        }
        // Written whole through a temp file, so a crash never leaves half a file
        const tmp = `${this.file}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify(nest(next), null, 2) + "\n");
        renameSync(tmp, this.file);
        this.central = next;
        // You've chosen about working on his own once: the intro isn't offered anymore
        if (path === "auto.enabled" && value !== null) this.store.setState(AUTO_SET_UP, new Date().toISOString());
    }

    /** Whether working on his own was ever set: switched on now, or set either way before */
    autoSetUp(): boolean {
        return this.effective().auto.enabled || this.store.getState(AUTO_SET_UP) !== null;
    }

    /** Sets a project's own value; null makes it follow the central one again */
    setForProject(projectId: number, path: string, value: unknown): void {
        const def = settingDef(path);
        if (!def) throw new SettingsError("unknown_setting");
        if (!def.perProject) throw new SettingsError(`${path} can't be set per project`);
        if (value === null) return this.store.setProjectSetting(projectId, path, null);
        const checked = checkValue(def, value);
        if (!checked.ok) throw new SettingsError(`${path} must be ${checked.error}`);
        this.store.setProjectSetting(projectId, path, checked.value);
    }
}
