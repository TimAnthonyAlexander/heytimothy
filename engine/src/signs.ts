// Signs that you're working in a project, so Timothy doesn't start there on his own:
// uncommitted changes, a commit or branch switch, a saved file, and a browser that newly
// connected to a dev server running in the project's folder. Timothy's own builds leave
// the same traces, so whatever happened during one of them isn't counted.
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { isClean, lastActivity, repoRoot } from "./git.ts";
import type { Project, Store } from "./store.ts";

export interface ProjectSigns {
    readonly dirty: boolean;
    // When you last showed signs of working in it (ms), 0 for never
    readonly lastAt: number;
}

export interface SignReader {
    /** A new look at the dev servers' connections; once a tick. `working`: projects Timothy is in right now */
    look(projects: readonly Project[], working: ReadonlySet<number>, at: number): Promise<void>;
    of(project: Project): Promise<ProjectSigns>;
    /** Stops watching; the next look counts every open connection as old */
    forget(): void;
}

// ── Dev servers ──

export interface TcpEntry {
    readonly pid: number;
    readonly local: string;
    readonly remote: string | null;
    readonly state: string;
}

/** `lsof -nP -iTCP -FpnT` as entries */
export function parseLsof(out: string): TcpEntry[] {
    const entries: { pid: number; local: string; remote: string | null; state: string }[] = [];
    let pid = 0;
    for (const line of out.split("\n")) {
        const v = line.slice(1);
        if (line[0] === "p") pid = Number(v);
        else if (line[0] === "n") {
            const [local, remote] = v.split("->");
            entries.push({ pid, local: local!, remote: remote ?? null, state: "" });
        } else if (line[0] === "T" && v.startsWith("ST=") && entries.length) entries[entries.length - 1]!.state = v.slice(3);
    }
    return entries;
}

/** `lsof -a -p … -d cwd -Fpn` as pid → folder */
export function parseCwds(out: string): Map<number, string> {
    const cwds = new Map<number, string>();
    let pid = 0;
    for (const line of out.split("\n")) {
        if (line[0] === "p") pid = Number(line.slice(1));
        else if (line[0] === "n") cwds.set(pid, line.slice(1));
    }
    return cwds;
}

const portOf = (addr: string) => addr.slice(addr.lastIndexOf(":") + 1);
const isLocal = (addr: string) => /^(127\.|\[::1\]|localhost|\[::ffff:127\.)/.test(addr);
export const inside = (dir: string, folder: string) => dir === folder || dir.startsWith(folder.replace(/\/+$/, "") + "/");

export interface Connection {
    readonly key: string;
    readonly projectId: number;
}

/**
 * Connections from this computer to a server listening from inside a project's code folder.
 * The servers' own connections (one dev server proxying to another) aren't a browser.
 */
export function devConnections(entries: readonly TcpEntry[], cwds: ReadonlyMap<number, string>, projects: readonly Pick<Project, "id" | "codeFolders">[], self: number): Connection[] {
    const servers = new Map<string, number>();
    const serverPids = new Set<number>();
    for (const e of entries) {
        if (e.state !== "LISTEN" || e.pid === self) continue;
        const cwd = cwds.get(e.pid);
        const project = cwd && projects.find((p) => p.codeFolders.some((f) => inside(cwd, f)));
        if (!project) continue;
        servers.set(portOf(e.local), project.id);
        serverPids.add(e.pid);
    }
    return entries
        .filter((e) => e.state === "ESTABLISHED" && e.remote && !serverPids.has(e.pid) && isLocal(e.local) && isLocal(e.remote) && servers.has(portOf(e.remote)))
        .map((e) => ({ key: `${e.pid} ${e.local}->${e.remote}`, projectId: servers.get(portOf(e.remote!))! }));
}

export interface Seen {
    readonly projectId: number;
    // When it was first seen (ms); 0 for already open when watching began
    readonly since: number;
    // It appeared while Timothy worked in that project: likely you watching him
    readonly duringWork: boolean;
}

/** What's open now, each with when it was first seen. `before` null: the first look */
export function track(before: ReadonlyMap<string, Seen> | null, now: readonly Connection[], at: number, working: ReadonlySet<number>): Map<string, Seen> {
    const out = new Map<string, Seen>();
    for (const c of now) {
        const known = before?.get(c.key);
        out.set(c.key, known ?? { projectId: c.projectId, since: before === null ? 0 : at, duringWork: before !== null && working.has(c.projectId) });
    }
    return out;
}

/** When a browser last newly connected to the project's dev server (ms), 0 for never */
export const lastVisit = (seen: ReadonlyMap<string, Seen>, projectId: number): number =>
    Math.max(0, ...[...seen.values()].filter((s) => s.projectId === projectId && !s.duringWork).map((s) => s.since));

// ── Files ──

const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "target", "vendor", "venv", "__pycache__", "coverage", "DerivedData", "Pods", "logs", "log", "tmp", "temp", "storage"]);
// Written by running apps, not by you
const SKIP_FILES = /\.(log|db|sqlite3?|pid)$|-(wal|shm|journal)$/;
const WALK_CAP = 10_000;

/** The newest modification time (ms) of the files in a folder, skipping hidden, dependency and build folders; looks at most `cap` entries */
export async function newestFile(folder: string, cap = WALK_CAP): Promise<number> {
    let newest = 0;
    let seen = 0;
    const dirs = [folder];
    while (dirs.length && seen < cap) {
        const dir = dirs.shift()!;
        const entries = (await readdir(dir, { withFileTypes: true }).catch(() => [])).slice(0, cap - seen);
        seen += entries.length;
        const files: string[] = [];
        for (const e of entries) {
            if (e.name.startsWith(".")) continue;
            if (e.isDirectory() && !SKIP_DIRS.has(e.name)) dirs.push(join(dir, e.name));
            else if (e.isFile() && !SKIP_FILES.test(e.name)) files.push(join(dir, e.name));
        }
        for (const s of await Promise.all(files.map((f) => stat(f).catch(() => null)))) if (s && s.mtimeMs > newest) newest = s.mtimeMs;
    }
    return newest;
}

// ── Together ──

// After a build, what Ye left (its branch switch back, the files it touched) is still his
const BUILD_GRACE_MS = 10 * 60_000;
const FILES_TTL_MS = 2 * 60_000;

/** The newest of `times` that doesn't fall into one of Timothy's own working spans */
export const userSign = (times: readonly number[], timothy: readonly (readonly [number, number])[]): number =>
    Math.max(0, ...times.filter((t) => !timothy.some(([from, to]) => t >= from && t <= to)));

async function run(cmd: string[]): Promise<string> {
    try {
        const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
        const timer = setTimeout(() => proc.kill(), 5000);
        const out = await new Response(proc.stdout).text();
        clearTimeout(timer);
        return out;
    } catch {
        return "";
    }
}

export class Signs implements SignReader {
    private seen: Map<string, Seen> | null = null;
    private readonly files = new Map<string, { readonly at: number; readonly newest: number }>();

    constructor(private readonly store: Store) {}

    async look(projects: readonly Project[], working: ReadonlySet<number>, at: number): Promise<void> {
        const entries = parseLsof(await run(["lsof", "-nP", "-iTCP", "-FpnT"]));
        // The engine itself always listens: nothing at all means lsof failed, and what we knew stays
        if (entries.length === 0) return;
        const pids = [...new Set(entries.filter((e) => e.state === "LISTEN" && e.pid !== process.pid).map((e) => e.pid))];
        const cwds = pids.length ? parseCwds(await run(["lsof", "-a", "-p", pids.join(","), "-d", "cwd", "-Fpn"])) : new Map<number, string>();
        this.seen = track(this.seen, devConnections(entries, cwds, projects, process.pid), at, working);
    }

    forget(): void {
        this.seen = null;
    }

    async of(project: Project): Promise<ProjectSigns> {
        const repos = [...new Set((await Promise.all(project.codeFolders.map(repoRoot))).filter((r): r is string => r !== null))];
        const clean = await Promise.all(repos.map((r) => isClean(r).catch(() => true)));
        const git = await Promise.all(repos.map(async (r) => (await lastActivity(r)) * 1000));
        const files = await Promise.all(project.codeFolders.map((f) => this.newest(f)));
        const timothy = this.store
            .builds(project.id, 20)
            .map((b) => [Date.parse(b.startedAt), (b.finishedAt ? Date.parse(b.finishedAt) : Date.now()) + BUILD_GRACE_MS] as const);
        return {
            dirty: clean.includes(false),
            lastAt: Math.max(userSign([...git, ...files], timothy), this.seen ? lastVisit(this.seen, project.id) : 0),
        };
    }

    private async newest(folder: string): Promise<number> {
        const hit = this.files.get(folder);
        if (hit && Date.now() - hit.at < FILES_TTL_MS) return hit.newest;
        const newest = await newestFile(folder);
        this.files.set(folder, { at: Date.now(), newest });
        return newest;
    }
}
