import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

// Each entry runs once, in order, and is never edited after it shipped.
const MIGRATIONS: readonly string[] = [
    `CREATE TABLE llm_call (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        purpose TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cache_read_tokens INTEGER NOT NULL,
        cache_write_tokens INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        ok INTEGER NOT NULL
    )`,
    `CREATE TABLE project (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE TABLE project_folder (
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('code', 'docs')),
        path TEXT NOT NULL,
        position INTEGER NOT NULL,
        PRIMARY KEY (project_id, kind, path)
    );
    CREATE TABLE person (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE
    );
    CREATE TABLE project_person (
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        person_id INTEGER NOT NULL REFERENCES person(id),
        position INTEGER NOT NULL,
        PRIMARY KEY (project_id, person_id)
    );
    CREATE TABLE dream_run (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error TEXT,
        turns INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE proposal (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        dream_run_id INTEGER NOT NULL REFERENCES dream_run(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        what TEXT NOT NULL,
        why TEXT NOT NULL,
        created_at TEXT NOT NULL
    );`,
    // The dreamer's whole conversation, thinking included
    `ALTER TABLE dream_run ADD COLUMN transcript TEXT`,
    // A project's own settings, only those that differ from the central ones
    `CREATE TABLE project_setting (
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (project_id, path)
    )`,
];

export interface NewProject {
    readonly name: string;
    readonly codeFolders: readonly string[];
    readonly docFolders: readonly string[];
    readonly people: readonly string[];
}

export interface Project extends NewProject {
    readonly id: number;
    readonly createdAt: string;
}

export interface DreamRun {
    readonly id: number;
    readonly projectId: number;
    readonly status: "running" | "done" | "failed";
    readonly startedAt: string;
    readonly finishedAt: string | null;
    readonly error: string | null;
    readonly turns: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
}

export interface NewProposal {
    readonly title: string;
    readonly what: string;
    readonly why: string;
}

export interface Proposal extends NewProposal {
    readonly id: number;
    readonly projectId: number;
    readonly dreamRunId: number;
    readonly createdAt: string;
}

const now = (): string => new Date().toISOString();

// Everything but the transcript, which can be large and is read on its own
const DREAM_RUN_COLUMNS = "id, project_id, status, started_at, finished_at, error, turns, input_tokens, output_tokens";

const toDreamRun = (r: Record<string, unknown>): DreamRun => ({
    id: r.id as number,
    projectId: r.project_id as number,
    status: r.status as DreamRun["status"],
    startedAt: r.started_at as string,
    finishedAt: (r.finished_at as string | null) ?? null,
    error: (r.error as string | null) ?? null,
    turns: r.turns as number,
    inputTokens: r.input_tokens as number,
    outputTokens: r.output_tokens as number,
});

export interface LlmCallRecord {
    readonly purpose: string;
    readonly model: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly durationMs: number;
    readonly ok: boolean;
}

export class Store {
    readonly db: Database;

    constructor(file: string) {
        if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
        this.db = new Database(file, { create: true, strict: true });
        this.db.exec("PRAGMA journal_mode = WAL");
        this.db.exec("PRAGMA foreign_keys = ON");
        this.migrate();
    }

    private migrate(): void {
        const version = (this.db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
        for (let i = version; i < MIGRATIONS.length; i++) {
            this.db.transaction(() => {
                this.db.exec(MIGRATIONS[i]!);
                this.db.exec(`PRAGMA user_version = ${i + 1}`);
            })();
        }
    }

    recordLlmCall(call: LlmCallRecord): void {
        this.db
            .query(
                `INSERT INTO llm_call (at, purpose, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms, ok)
                 VALUES ($at, $purpose, $model, $input, $output, $cacheRead, $cacheWrite, $duration, $ok)`,
            )
            .run({
                at: new Date().toISOString(),
                purpose: call.purpose,
                model: call.model,
                input: call.inputTokens,
                output: call.outputTokens,
                cacheRead: call.cacheReadTokens,
                cacheWrite: call.cacheWriteTokens,
                duration: call.durationMs,
                ok: call.ok ? 1 : 0,
            });
    }

    createProject(input: NewProject): Project {
        return this.db.transaction(() => {
            const createdAt = now();
            const { id } = this.db
                .query("INSERT INTO project (name, created_at) VALUES ($name, $createdAt) RETURNING id")
                .get({ name: input.name, createdAt }) as { id: number };
            this.addFoldersAndPeople(id, input);
            return this.getProject(id)!;
        })();
    }

    /** Replaces the project's name, folders and people (all given) */
    updateProject(id: number, input: NewProject): Project | null {
        if (!this.getProject(id)) return null;
        return this.db.transaction(() => {
            this.db.query("UPDATE project SET name = $name WHERE id = $id").run({ id, name: input.name });
            this.db.query("DELETE FROM project_folder WHERE project_id = $id").run({ id });
            this.db.query("DELETE FROM project_person WHERE project_id = $id").run({ id });
            this.addFoldersAndPeople(id, input);
            return this.getProject(id)!;
        })();
    }

    deleteProject(id: number): boolean {
        return this.db.query("DELETE FROM project WHERE id = $id").run({ id }).changes > 0;
    }

    private addFoldersAndPeople(id: number, input: NewProject): void {
        const folder = this.db.query("INSERT OR IGNORE INTO project_folder (project_id, kind, path, position) VALUES ($id, $kind, $path, $position)");
        input.codeFolders.forEach((path, position) => folder.run({ id, kind: "code", path, position }));
        input.docFolders.forEach((path, position) => folder.run({ id, kind: "docs", path, position }));
        // A friend in several projects is one person: names match without case
        const person = this.db.query("INSERT INTO person (name) VALUES ($name) ON CONFLICT (name) DO UPDATE SET name = name RETURNING id");
        const member = this.db.query("INSERT OR IGNORE INTO project_person (project_id, person_id, position) VALUES ($id, $personId, $position)");
        input.people.forEach((name, position) => {
            const { id: personId } = person.get({ name }) as { id: number };
            member.run({ id, personId, position });
        });
    }

    getProject(id: number): Project | null {
        const row = this.db.query("SELECT id, name, created_at FROM project WHERE id = $id").get({ id }) as
            | { id: number; name: string; created_at: string }
            | null;
        if (!row) return null;
        const folders = this.db
            .query("SELECT kind, path FROM project_folder WHERE project_id = $id ORDER BY position")
            .all({ id }) as { kind: "code" | "docs"; path: string }[];
        const people = this.db
            .query("SELECT person.name FROM project_person JOIN person ON person.id = project_person.person_id WHERE project_id = $id ORDER BY position")
            .all({ id }) as { name: string }[];
        return {
            id: row.id,
            name: row.name,
            createdAt: row.created_at,
            codeFolders: folders.filter((f) => f.kind === "code").map((f) => f.path),
            docFolders: folders.filter((f) => f.kind === "docs").map((f) => f.path),
            people: people.map((p) => p.name),
        };
    }

    listProjects(): Project[] {
        const ids = this.db.query("SELECT id FROM project ORDER BY name COLLATE NOCASE").all() as { id: number }[];
        return ids.map(({ id }) => this.getProject(id)!);
    }

    startDreamRun(projectId: number): DreamRun {
        const { id } = this.db
            .query("INSERT INTO dream_run (project_id, status, started_at) VALUES ($projectId, 'running', $at) RETURNING id")
            .get({ projectId, at: now() }) as { id: number };
        return this.getDreamRun(id)!;
    }

    finishDreamRun(
        id: number,
        result: {
            readonly ok: boolean;
            readonly error?: string;
            readonly turns: number;
            readonly inputTokens: number;
            readonly outputTokens: number;
            readonly proposals: readonly NewProposal[];
            readonly transcript?: unknown;
        },
    ): void {
        this.db.transaction(() => {
            const run = this.getDreamRun(id)!;
            this.db
                .query(
                    `UPDATE dream_run SET status = $status, finished_at = $at, error = $error, turns = $turns,
                     input_tokens = $input, output_tokens = $output, transcript = $transcript WHERE id = $id`,
                )
                .run({
                    id,
                    status: result.ok ? "done" : "failed",
                    at: now(),
                    error: result.error ?? null,
                    turns: result.turns,
                    input: result.inputTokens,
                    output: result.outputTokens,
                    transcript: result.transcript === undefined ? null : JSON.stringify(result.transcript),
                });
            const insert = this.db.query(
                "INSERT INTO proposal (project_id, dream_run_id, title, what, why, created_at) VALUES ($projectId, $runId, $title, $what, $why, $at)",
            );
            for (const p of result.proposals) insert.run({ projectId: run.projectId, runId: id, title: p.title, what: p.what, why: p.why, at: now() });
        })();
    }

    // A run left 'running' by an engine that stopped mid-dream never finishes on its own
    failInterruptedRuns(): void {
        this.db.query("UPDATE dream_run SET status = 'failed', finished_at = $at, error = 'The engine stopped during this dream.' WHERE status = 'running'").run({ at: now() });
    }

    getDreamRun(id: number): DreamRun | null {
        const row = this.db.query(`SELECT ${DREAM_RUN_COLUMNS} FROM dream_run WHERE id = $id`).get({ id }) as Record<string, unknown> | null;
        return row ? toDreamRun(row) : null;
    }

    dreamRuns(projectId: number, limit = 10): DreamRun[] {
        return (this.db.query(`SELECT ${DREAM_RUN_COLUMNS} FROM dream_run WHERE project_id = $projectId ORDER BY id DESC LIMIT $limit`).all({ projectId, limit }) as Record<string, unknown>[]).map(toDreamRun);
    }

    dreamTranscript(id: number): unknown {
        const row = this.db.query("SELECT transcript FROM dream_run WHERE id = $id").get({ id }) as { transcript: string | null } | null;
        return row?.transcript ? JSON.parse(row.transcript) : null;
    }

    proposals(projectId: number): Proposal[] {
        const rows = this.db.query("SELECT * FROM proposal WHERE project_id = $projectId ORDER BY id DESC").all({ projectId }) as Record<string, unknown>[];
        return rows.map((r) => ({
            id: r.id as number,
            projectId: r.project_id as number,
            dreamRunId: r.dream_run_id as number,
            title: r.title as string,
            what: r.what as string,
            why: r.why as string,
            createdAt: r.created_at as string,
        }));
    }

    projectSettings(projectId: number): Record<string, unknown> {
        const rows = this.db.query("SELECT path, value FROM project_setting WHERE project_id = $projectId").all({ projectId }) as { path: string; value: string }[];
        return Object.fromEntries(rows.map((r) => [r.path, JSON.parse(r.value)]));
    }

    setProjectSetting(projectId: number, path: string, value: string | number | boolean | null): void {
        if (value === null) {
            this.db.query("DELETE FROM project_setting WHERE project_id = $projectId AND path = $path").run({ projectId, path });
            return;
        }
        this.db
            .query("INSERT INTO project_setting (project_id, path, value) VALUES ($projectId, $path, $value) ON CONFLICT (project_id, path) DO UPDATE SET value = excluded.value")
            .run({ projectId, path, value: JSON.stringify(value) });
    }

    llmCallCount(): number {
        return (this.db.query("SELECT COUNT(*) AS n FROM llm_call").get() as { n: number }).n;
    }

    close(): void {
        this.db.close();
    }
}
