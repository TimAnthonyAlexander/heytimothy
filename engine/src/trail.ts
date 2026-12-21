// What Timothy is doing right now, step by step: each tool call of a running build or
// dream, in plain words. Kept in memory while the run lasts; the Now page shows it live.
import { realpathSync } from "node:fs";
import { basename } from "node:path";

export interface Step {
    readonly id: number;
    readonly at: string;
    readonly text: string;
}

const KEPT = 30;
let nextId = 1;
const trails = new Map<string, Step[]>();

export const trailKey = (kind: "build" | "dream", id: number): string => `${kind}:${id}`;

export function pushStep(key: string, text: string | null): void {
    if (!text) return;
    const steps = trails.get(key) ?? [];
    steps.push({ id: nextId++, at: new Date().toISOString(), text });
    trails.set(key, steps.slice(-KEPT));
}

export const endTrail = (key: string): void => void trails.delete(key);

/** The newest steps first */
export const recentSteps = (key: string, n = 8): Step[] => (trails.get(key) ?? []).slice(-n).reverse();

const clip = (s: string, max = 72) => {
    const line = s.split("\n")[0]!.trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** A path as the owner knows it: inside the project, from its folder (and the folder's name when there are several) */
export function shortPath(path: string, roots: readonly string[]): string {
    for (const root of roots) {
        // Tools may report the real path (/private/tmp for /tmp on macOS)
        for (const r of new Set([root, real(root)])) {
            if (path === r) return basename(root);
            if (path.startsWith(`${r}/`)) {
                const rest = path.slice(r.length + 1);
                return roots.length > 1 ? `${basename(root)}/${rest}` : rest;
            }
        }
    }
    return path.replace(/^\/Users\/[^/]+/, "~");
}

const real = (p: string) => {
    try {
        return realpathSync(p);
    } catch {
        return p;
    }
};

/** One tool call, as a step a person would describe; null for calls not worth showing */
export function stepFor(tool: string, input: unknown, roots: readonly string[]): string | null {
    const i = (input ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : "");
    const path = () => shortPath(str("path"), roots);
    switch (tool) {
        case "Read":
        case "read_file":
            return `Reading ${path()}`;
        case "list_dir":
            return `Looking through ${path()}`;
        case "list_folders":
            return "Looking at the project's folders";
        case "Edit":
            return `Editing ${path()}`;
        case "Write":
            return `Writing ${path()}`;
        case "Grep":
        case "search":
            return `Searching for "${clip(str("pattern"), 40)}"`;
        case "Glob":
            return `Looking for ${clip(str("pattern"), 40)}`;
        case "Bash": {
            // Ye often starts with `cd <repo> &&`; what follows is the step
            const cmd = str("command").trim().replace(/^cd\s+("[^"]*"|'[^']*'|\S+)\s*&&\s*/, "");
            if (/^git commit\b/.test(cmd)) return "Committing";
            if (/^git (switch|checkout)\b/.test(cmd)) return `Switching branches`;
            if (/^git stash push\b/.test(cmd)) return "Setting your old changes aside";
            if (/^git stash pop\b/.test(cmd)) return "Putting your changes back";
            return `Running ${clip(cmd)}`;
        }
        case "Diagnostics":
            return str("check") === "lint" ? "Running the linter" : "Type-checking";
        case "WebSearch":
            return `Searching the web for "${clip(str("query"), 40)}"`;
        case "WebFetch":
            return `Reading ${clip(str("url"))}`;
        case "Task":
            return "Handing part of the work to a helper";
        default:
            return null;
    }
}
