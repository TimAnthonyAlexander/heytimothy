// Project summaries: what each project is, written by the summarizer from its central files,
// so Timothy knows the projects he helps decide about. A summary is written when a project has
// none, and again only when what it was written from changed: the central files (by hash, at
// most every few hours) or the owner's notes. Checks are cheap (a few small reads) and happen
// at most once per CHECK_EVERY per project, on the tick or when the page or Talk asks; one
// summary is written at a time, never for a project that's off, and a failure isn't retried
// for the same files before RETRY_AFTER. The owner's notes are his and are never rewritten.
import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { runRole } from "./roles/runner.ts";
import { summarizerPrompt, summarizerRole, type CentralFile, type Gathered } from "./roles/summarizer.ts";
import type { SettingsService } from "./settings.ts";
import type { Project, Store } from "./store.ts";
import { insideProject, SECRET_NAME, SKIPPED_DIRS } from "./tools/projectFiles.ts";

export const CHECK_EVERY_MS = 10 * 60_000;
// A changed file rewrites the summary at most this often (a busy CLAUDE.md changes daily)
export const REWRITE_GAP_MS = 6 * 3_600_000;
const RETRY_AFTER_MS = 3_600_000;

const AGENT_NOTES = ["CLAUDE.md", "YE.md", "AGENTS.md"];
const MANIFESTS = [
    "package.json",
    "composer.json",
    "Cargo.toml",
    "pyproject.toml",
    "go.mod",
    "Gemfile",
    "requirements.txt",
    "pubspec.yaml",
    "Package.swift",
    "build.gradle",
    "build.gradle.kts",
    "mix.exs",
    "deno.json",
];
const README = /^readme(\.(md|markdown|txt|rst))?$/i;
const DOC_FILE = /\.(md|markdown|txt|rst)$/i;
// The docs that most likely say what a project is come first
const MAIN_DOC = /readme|index|overview|about|vision|concept|product|business|plan|roadmap|spec/i;

const NOTES_MAX = 12_000;
const README_MAX = 8_000;
const MANIFEST_MAX = 4_000;
const DOC_MAX = 2_500;
const DOCS_PER_FOLDER = 3;
const LISTING_MAX = 80;
const TOTAL_MAX = 60_000;
const FILE_BYTES_MAX = 2_000_000;

type Entry = { readonly name: string; readonly dir: boolean };

async function entriesOf(folder: string): Promise<Entry[]> {
    try {
        return (await readdir(folder, { withFileTypes: true }))
            .filter((e) => (e.isFile() || e.isDirectory()) && !e.name.startsWith(".") && !SECRET_NAME.test(e.name) && !(e.isDirectory() && SKIPPED_DIRS.has(e.name)))
            .map((e) => ({ name: e.name, dir: e.isDirectory() }))
            .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
        return [];
    }
}

const listing = (entries: readonly Entry[]) => {
    const names = [...entries.filter((e) => e.dir).map((e) => `${e.name}/`), ...entries.filter((e) => !e.dir).map((e) => e.name)];
    return names.length > LISTING_MAX ? [...names.slice(0, LISTING_MAX), `… ${names.length - LISTING_MAX} more`] : names;
};

/**
 * The files a summary is written from, read by the harness (never more than their start): in
 * each code folder its agent notes, READMEs and package manifest; in each document folder its
 * names and the start of a few main docs. The hash covers what's read and the document folders'
 * names, not the code folders' (adding a file there says nothing new about the project).
 */
export async function centralFiles(project: Project): Promise<Gathered> {
    const files: CentralFile[] = [];
    const seen = new Set<string>();
    let total = 0;
    const read = async (path: string, max: number) => {
        if (total >= TOTAL_MAX) return;
        try {
            const real = await insideProject(project, path);
            if (seen.has(real)) return;
            const s = await stat(real);
            if (!s.isFile() || s.size > FILE_BYTES_MAX) return;
            const bytes = await Bun.file(real).bytes();
            if (bytes.includes(0)) return;
            const text = new TextDecoder().decode(bytes);
            const room = Math.min(max, TOTAL_MAX - total);
            seen.add(real);
            files.push({ path, text: text.slice(0, room), cut: text.length > room });
            total += Math.min(text.length, room);
        } catch {
            // Gone, unreadable or pointing out of the project: not central
        }
    };
    const named = (entries: readonly Entry[], name: string) => entries.find((e) => !e.dir && e.name.toLowerCase() === name.toLowerCase());

    const listings: Gathered["listings"][number][] = [];
    for (const folder of project.codeFolders) {
        const entries = await entriesOf(folder);
        listings.push({ folder, kind: "code", names: listing(entries) });
        for (const n of AGENT_NOTES) {
            const e = named(entries, n);
            if (e) await read(join(folder, e.name), NOTES_MAX);
        }
        for (const e of entries.filter((x) => !x.dir && README.test(x.name)).slice(0, 2)) await read(join(folder, e.name), README_MAX);
        for (const n of MANIFESTS) {
            const e = named(entries, n);
            if (e) await read(join(folder, e.name), MANIFEST_MAX);
        }
    }
    for (const folder of project.docFolders) {
        const entries = await entriesOf(folder);
        listings.push({ folder, kind: "docs", names: listing(entries) });
        const docs = entries.filter((e) => !e.dir && DOC_FILE.test(e.name)).sort((a, b) => Number(MAIN_DOC.test(b.name)) - Number(MAIN_DOC.test(a.name)) || a.name.localeCompare(b.name));
        for (const e of docs.slice(0, DOCS_PER_FOLDER)) await read(join(folder, e.name), DOC_MAX);
    }

    const hash = createHash("sha256")
        .update(JSON.stringify({ files: files.map((f) => [f.path, f.text]), docs: listings.filter((l) => l.kind === "docs").map((l) => [l.folder, l.names]) }))
        .digest("hex");
    return { files, listings, hash };
}

/** A project's summary as the app and Talk get it */
export interface SummaryView {
    readonly summary: string | null;
    readonly gist: string | null;
    readonly writtenAt: string | null;
    readonly ownerNotes: string;
    // One is being written right now
    readonly writing: boolean;
}

export class Summaries {
    private readonly checked = new Map<number, number>();
    private readonly failed = new Map<number, { readonly key: string; readonly at: number }>();
    private readonly queued = new Set<number>();
    // Asked again while one was being written: look once more when it's done
    private readonly again = new Set<number>();
    private chain: Promise<void> = Promise.resolve();

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        // Paused ("don't use my tokens today"), or the project's daily budget is used up: nothing
        // is written unless you asked for it
        private readonly paused: (at: Date, projectId: number) => boolean = () => false,
    ) {}

    view(projectId: number): SummaryView {
        const s = this.store.projectSummary(projectId);
        return { summary: s?.summary ?? null, gist: s?.gist ?? null, writtenAt: s?.writtenAt ?? null, ownerNotes: s?.ownerNotes ?? "", writing: this.queued.has(projectId) };
    }

    /**
     * Projects that are on, each at most once per CHECK_EVERY, so summaries get written without
     * anyone opening a page. Gently: the tick queues at most one, and none while one is being
     * written; the rest wait for later ticks.
     */
    async tick(at = new Date()): Promise<void> {
        for (const p of this.store.listProjects()) {
            if (this.queued.size > 0) return;
            await this.check(p.id, { at });
        }
    }

    /**
     * Writes the project's summary when it's due. `force` (you changed the notes) skips the
     * check interval, the pause and the rewrite gap. True when a summary was queued.
     */
    async check(projectId: number, { at = new Date(), force = false }: { at?: Date; force?: boolean } = {}): Promise<boolean> {
        try {
            const project = this.store.getProject(projectId);
            if (!project || project.off || project.codeFolders.length + project.docFolders.length === 0) return false;
            if (!force) {
                const last = this.checked.get(projectId);
                if (last !== undefined && at.getTime() - last < CHECK_EVERY_MS) return false;
                if (this.paused(at, projectId)) return false;
            }
            this.checked.set(projectId, at.getTime());
            if (this.queued.has(projectId)) {
                if (force) this.again.add(projectId);
                return false;
            }
            const { hash } = await centralFiles(project);
            if (!this.due(projectId, hash, at, force) || this.queued.has(projectId)) return false;
            this.queued.add(projectId);
            this.chain = this.chain
                .then(() => this.write(projectId, at, !force))
                .catch(() => {})
                .finally(() => {
                    this.queued.delete(projectId);
                    if (this.again.delete(projectId)) void this.check(projectId, { force: true });
                });
            return true;
        } catch {
            return false;
        }
    }

    private due(projectId: number, hash: string, at: Date, force: boolean): boolean {
        const s = this.store.projectSummary(projectId);
        const notes = s?.ownerNotes ?? "";
        const stale =
            !s?.summary ||
            s.writtenWithNotes !== notes ||
            (s.filesHash !== hash && (force || !s.writtenAt || at.getTime() - Date.parse(s.writtenAt) >= REWRITE_GAP_MS));
        if (!stale) return false;
        const failed = this.failed.get(projectId);
        return force || !failed || failed.key !== `${hash}\n${notes}` || at.getTime() - failed.at >= RETRY_AFTER_MS;
    }

    /** `auto`: written because it was due, not because you corrected it; counts toward the project's daily budget */
    private async write(projectId: number, at: Date, auto: boolean): Promise<void> {
        const project = this.store.getProject(projectId);
        // Switched off while it waited
        if (!project || project.off) return;
        const gathered = await centralFiles(project);
        const notes = this.store.projectSummary(projectId)?.ownerNotes ?? "";
        const settings = this.config.effective(projectId);
        const out = await runRole(summarizerRole(settings.models.summary), summarizerPrompt(project, notes, gathered), project, { baseUrl: settings.dario.baseUrl, store: this.store, projectId, auto });
        if (!out.result) {
            this.failed.set(projectId, { key: `${gathered.hash}\n${notes}`, at: at.getTime() });
            return;
        }
        this.failed.delete(projectId);
        this.store.saveSummary(projectId, { ...out.result, filesHash: gathered.hash, writtenWithNotes: notes, model: settings.models.summary.model }, at.toISOString());
    }

    /** For tests: until every queued summary is written */
    settled(): Promise<void> {
        return this.chain;
    }
}
