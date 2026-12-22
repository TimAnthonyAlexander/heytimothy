// What Timothy is doing right now: each tool call of a running build or dream, in plain words
// ("Reading the code", "Running the tests", "Committing"), never a file name or a command.
// The same words in a row collapse into one step that keeps the time it began, so the app can
// time a slow one; a tally counts what he did in the whole run ("12 reads, 3 edits, 4 commands").
// Kept in memory while the run lasts; the Now page and the widget show it live.
import { realpathSync } from "node:fs";
import { isAbsolute } from "node:path";

export interface Step {
    // Stable while repeats collapse into it
    readonly id: number;
    // When this step began (its first call)
    readonly at: string;
    readonly text: string;
    // How many calls in a row it stands for
    readonly count: number;
    // The id of its newest call: changes with every call, for a blink per real step
    readonly last: number;
}

/** What a call counts as in the tally */
export type StepKind = "read" | "search" | "edit" | "command";

export interface Tally {
    readonly reads: number;
    readonly searches: number;
    readonly edits: number;
    readonly commands: number;
}

/** One call, as the trail takes it */
export interface Said {
    readonly text: string;
    readonly kind: StepKind | null;
}

const KEPT = 30;
const TALLIED: Record<StepKind, keyof Tally> = { read: "reads", search: "searches", edit: "edits", command: "commands" };
const NO_TALLY: Tally = { reads: 0, searches: 0, edits: 0, commands: 0 };

let nextId = 1;
const trails = new Map<string, { steps: Step[]; tally: Tally }>();

export const trailKey = (kind: "build" | "dream", id: number): string => `${kind}:${id}`;

export function pushStep(key: string, said: Said | null, at = new Date()): void {
    if (!said) return;
    const trail = trails.get(key) ?? { steps: [], tally: NO_TALLY };
    // Never a secret, whatever words a step ends up with
    const text = maskSecrets(said.text);
    const id = nextId++;
    const prev = trail.steps.at(-1);
    if (prev?.text === text) trail.steps[trail.steps.length - 1] = { ...prev, count: prev.count + 1, last: id };
    else trail.steps.push({ id, at: at.toISOString(), text, count: 1, last: id });
    trail.steps = trail.steps.slice(-KEPT);
    if (said.kind) trail.tally = { ...trail.tally, [TALLIED[said.kind]]: trail.tally[TALLIED[said.kind]] + 1 };
    trails.set(key, trail);
}

export const endTrail = (key: string): void => void trails.delete(key);

/**
 * The newest steps first, of one run or several running side by side (dreams about several
 * projects): the same words next to each other collapse into one step there too.
 */
export function recentSteps(keys: string | readonly string[], n = 8): Step[] {
    const all = (typeof keys === "string" ? [keys] : keys).flatMap((k) => trails.get(k)?.steps ?? []).sort((a, b) => b.last - a.last);
    const out: Step[] = [];
    for (const s of all) {
        const prev = out.at(-1);
        if (prev?.text === s.text) out[out.length - 1] = { id: Math.min(prev.id, s.id), at: prev.at < s.at ? prev.at : s.at, text: s.text, count: prev.count + s.count, last: prev.last };
        else out.push(s);
    }
    return out.slice(0, n);
}

/** What the runs did so far, added up; null when none is running */
export function tallyOf(keys: string | readonly string[]): Tally | null {
    const found = (typeof keys === "string" ? [keys] : keys).flatMap((k) => trails.get(k)?.tally ?? []);
    if (!found.length) return null;
    return found.reduce((a, t) => ({ reads: a.reads + t.reads, searches: a.searches + t.searches, edits: a.edits + t.edits, commands: a.commands + t.commands }), NO_TALLY);
}

/**
 * Secrets out of any text that may hold a command line: values after `-p` (attached, as
 * mysql takes them), `--password`, `--token` and the like, `PASSWORD=`-style variables,
 * credentials and tokens in URLs, and bearer tokens.
 */
export function maskSecrets(text: string): string {
    const HIDDEN = "•••";
    const value = String.raw`(?:'[^']*'|"[^"]*"|[^\s'"&;|]+)`;
    return (
        text
            // scheme://user:password@host
            .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+):[^\s@/]+@/gi, `$1:${HIDDEN}@`)
            // ?token=…&api_key=… in a URL
            .replace(/([?&](?:[a-z_]*token|[a-z_]*key|password|passwd|pwd|secret|sig|signature|auth|code)=)[^\s&#'"]+/gi, `$1${HIDDEN}`)
            // --password=…, --password …, --token …, --api-key …, --secret …
            .replace(new RegExp(String.raw`(--(?:[a-z-]*password|passwd|[a-z-]*token|[a-z-]*secret|api-?key|auth)(?:=|\s+))${value}`, "gi"), `$1${HIDDEN}`)
            // -p'…', -p"…", -psecret (attached, as mysql takes it)
            .replace(new RegExp(String.raw`(^|\s)(-p)(?=[^\s-])${value}`, "g"), `$1$2${HIDDEN}`)
            // DB_PASSWORD=…, GITHUB_TOKEN=…, API_KEY=…, MYSQL_PWD=…
            .replace(new RegExp(String.raw`(\b[A-Z_]*(?:PASSWORD|PASSWD|PWD|PASS|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)[A-Z0-9_]*\s*=\s*)${value}`, "g"), `$1${HIDDEN}`)
            .replace(new RegExp(String.raw`(\b(?:password|passwd|secret|api_?key|access_token|auth_token)\s*=\s*)${value}`, "g"), `$1${HIDDEN}`)
            // curl -u user:password
            .replace(new RegExp(String.raw`((?:^|\s)(?:-u|--user)\s+[^\s:]+:)${value}`, "g"), `$1${HIDDEN}`)
            // Authorization: Bearer …
            .replace(/(\b(?:bearer|basic)\s+)[A-Za-z0-9._~+/=-]{16,}/gi, `$1${HIDDEN}`)
    );
}

const real = (p: string) => {
    try {
        return realpathSync(p);
    } catch {
        return p;
    }
};

const inside = (path: string, folders: readonly string[]) =>
    folders.some((f) => [...new Set([f, real(f)])].some((r) => path === r || path.startsWith(`${r}/`)));

/** Where a project's files are: a read inside a document folder reads documents, not code */
export interface Folders {
    readonly code: readonly string[];
    readonly docs: readonly string[];
}

// What a shell command does, by its words, in order of what matters most when a command
// chains several (`git add -A && git commit …` is committing)
const COMMANDS: readonly (readonly [RegExp, string | null])[] = [
    [/^git stash( push\b| save\b| -|$)/, "Setting your old changes aside"],
    [/^git stash (pop|apply)\b/, "Putting your changes back"],
    [/^git commit\b/, "Committing"],
    [/^git push\b/, "Pushing"],
    [/^git (merge|pull)\b/, "Merging"],
    [/^git (rebase|cherry-pick)\b/, "Rebasing"],
    [/^git (switch|checkout)\b/, "Switching branches"],
    [/^(cargo|go|swift|mix|dotnet|flutter|dart|deno|artisan|make|just|rake|playwright|gradle|gradlew|mvn) test\b|^(vitest|jest|mocha|ava|pytest|py\.test|rspec|phpunit|pest|unittest|tap)\b|^xcodebuild\b.*\btest\b|^script (test|spec|e2e)\S*/, "Running the tests"],
    [/^(tsc|vue-tsc|mypy|pyright|phpstan|psalm|flow)\b|^cargo check\b|^script (typecheck|type-check|check-types|types|tsc|check)\b/, "Type-checking"],
    [/^(eslint|ruff|rubocop|golangci-lint|stylelint|oxlint|shellcheck|swiftlint)\b|^cargo clippy\b|^biome (lint|check)\b|^script lint\S*/, "Running the linter"],
    [/^(prettier|black|gofmt|rustfmt|pint|swiftformat)\b|^cargo fmt\b|^biome format\b|^script (format|fmt|prettier)\S*/, "Formatting"],
    [/^(cargo|go|swift) build\b|^(vite|next|tauri|webpack|esbuild|rollup|tsup) build\b|^(webpack|esbuild|rollup|tsup|xcodebuild|make|gradle|gradlew|mvn)\b|^script build\S*/, "Building"],
    [/^(bun|npm|pnpm|yarn) (install|i|add|ci|remove|rm|update|upgrade)\b|^yarn$|^composer (install|require|update|remove)\b|^pip3? install\b|^uv (add|sync|pip)\b|^poetry (add|install)\b|^cargo add\b|^bundle install\b|^go (get|mod)\b|^brew install\b/, "Installing dependencies"],
    [/^(mysql|mysqldump|psql|pg_dump|sqlite3|mongo|mongosh|redis-cli|prisma|drizzle-kit|knex)\b|^artisan (migrate|db|tinker)\b|^rails db\b/, "Working with the database"],
    [/^artisan serve\b|^rails (s|server)\b|^script (dev|start|serve|preview)\b/, "Starting the app"],
    [/^git (reset|restore|clean|revert)\b/, "Undoing changes"],
    [/^git (add|rm|mv)\b/, "Preparing a commit"],
    [/^(curl|wget|http|https|xh)\b/, "Fetching a page"],
    [/^(mkdir|mv|cp|rm|rmdir|touch|chmod|ln|tar|unzip|zip)\b/, "Moving files around"],
    [/^git (status|diff|log|show|blame|shortlog|describe|rev-parse|ls-files)\b|^git stash (list|show)\b/, "Looking at the changes"],
    [/^(grep|rg|ag|ack|fd)\b|^git grep\b/, "Searching"],
    [/^(cat|head|tail|less|more|wc|sed|awk|jq|bat|diff|nl|sort|uniq|cut)\b/, "Reading the code"],
    [/^(ls|tree|pwd|find|du|file|stat|which)\b/, "Looking around"],
    [/^git\b/, "Using git"],
    // Only setting up for the next part: not a step of its own
    [/^(cd|echo|printf|true|false|sleep|export|set|unset|source|\.|exit|:|wait)\b|^$/, null],
];
const PRIORITY = new Map(COMMANDS.map(([, text], i) => [text, i]));

/** One part of a chained command, without what only sets it up: `FOO=1 npx vitest` is `vitest` */
function normalized(part: string): string {
    let s = part.trim().replace(/^\(+|\)+$/g, "");
    for (let before = ""; before !== s; ) {
        before = s;
        s = s
            .replace(/^[A-Za-z_][A-Za-z0-9_]*=('[^']*'|"[^"]*"|\S*)\s*/, "")
            .replace(/^(sudo|time|env|nice|command|exec|xargs)\s+/, "")
            .replace(/^(npx|bunx|pnpx|pnpm exec|pnpm dlx|yarn dlx|uv run|poetry run|bundle exec|php|python3?\s+-m)\s+/, "")
            .replace(/^(\.\/|vendor\/bin\/|node_modules\/\.bin\/)/, "");
    }
    // A package script by its name: `bun run test:unit` is `script test:unit`
    const script = s.match(/^(bun|npm|pnpm|yarn|deno)\s+(?:run\s+|task\s+)?([\w:.-]+)/);
    if (script && !/^(install|i|add|ci|remove|rm|update|upgrade|exec|dlx|x|create|init)$/.test(script[2]!)) return `script ${script[2]}`;
    return s;
}

/** A shell command in plain words, never the command itself */
export function commandStep(command: string): string {
    const parts = command
        // A heredoc's text and quoted strings aren't commands, and may hold `;` or `|`
        .replace(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?\n\s*\1(?=\s|$)/g, "")
        .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''")
        .split(/&&|\|\||[;|\n]/)
        .map(normalized)
        .map((p) => COMMANDS.find(([re]) => re.test(p))?.[1] ?? "Running a command");
    const meaningful = parts.filter((t): t is string => t !== null);
    if (!meaningful.length) return "Running a command";
    return meaningful.reduce((best, t) => ((PRIORITY.get(t) ?? COMMANDS.length) < (PRIORITY.get(best) ?? COMMANDS.length) ? t : best));
}

/** One tool call, as a step a person would describe; null for calls not worth showing */
export function stepFor(tool: string, input: unknown, folders: Folders = { code: [], docs: [] }): Said | null {
    const i = (input ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : "");
    const reading = () => {
        const p = str("path");
        const docs = isAbsolute(p) ? inside(p, folders.docs) : folders.code.length === 0 && folders.docs.length > 0;
        return docs ? "Reading the documents" : "Reading the code";
    };
    switch (tool) {
        case "Read":
        case "read_file":
        case "list_dir":
            return { text: reading(), kind: "read" };
        case "list_folders":
            return { text: "Looking around", kind: "read" };
        case "Edit":
        case "Write":
            return { text: "Editing", kind: "edit" };
        case "Grep":
        case "Glob":
        case "search":
            return { text: "Searching", kind: "search" };
        case "Bash":
            return { text: commandStep(str("command")), kind: "command" };
        case "Diagnostics":
            return { text: str("check") === "lint" ? "Running the linter" : "Type-checking", kind: "command" };
        case "WebSearch":
            return { text: "Searching the web", kind: "search" };
        case "WebFetch":
            return { text: "Reading on the web", kind: "read" };
        case "Task":
            return { text: "Handing part of the work to a helper", kind: null };
        case "try_it":
            return { text: "Having the app tried out", kind: null };
        case "mcp__playwright__browser_take_screenshot":
            return { text: "Taking a screenshot", kind: null };
        default:
            return tool.startsWith("mcp__playwright__") ? { text: "Using the app in a browser", kind: null } : null;
    }
}
