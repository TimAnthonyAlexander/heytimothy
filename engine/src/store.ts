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
    // The weekly freeze: what each proposal is, what was decided, and the freezes themselves
    `ALTER TABLE proposal ADD COLUMN kind TEXT NOT NULL DEFAULT 'feature';
    ALTER TABLE proposal ADD COLUMN size TEXT NOT NULL DEFAULT 'M';
    ALTER TABLE proposal ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE proposal ADD COLUMN status TEXT NOT NULL DEFAULT 'open';
    ALTER TABLE proposal ADD COLUMN deferrals INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE proposal ADD COLUMN decided_at TEXT;
    ALTER TABLE proposal ADD COLUMN decided_by TEXT;
    CREATE TABLE freeze (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        opened_at TEXT NOT NULL,
        closes_at TEXT NOT NULL,
        closed_at TEXT,
        closed_by TEXT
    );
    CREATE TABLE state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );`,
    // A build: Ye working on one Go'd proposal, on its own branches in the project's repos
    `CREATE TABLE build (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        proposal_id INTEGER NOT NULL REFERENCES proposal(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        branch TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error TEXT,
        summary TEXT,
        branches TEXT NOT NULL DEFAULT '[]',
        problems TEXT NOT NULL DEFAULT '[]',
        model TEXT NOT NULL,
        ye_session TEXT,
        turns INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0
    )`,
    // A failed build you sent back to the queue with Try again
    `ALTER TABLE build ADD COLUMN requeued INTEGER NOT NULL DEFAULT 0`,
    // Started by Timothy on his own, not by you
    `ALTER TABLE build ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE dream_run ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;`,
    // A build you paused is parked ('paused') until the time you needed is over; your
    // old changes that a build set aside, until you say put them back or keep them aside
    `CREATE TABLE build_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        proposal_id INTEGER NOT NULL REFERENCES proposal(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        branch TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed', 'paused')),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error TEXT,
        summary TEXT,
        branches TEXT NOT NULL DEFAULT '[]',
        problems TEXT NOT NULL DEFAULT '[]',
        model TEXT NOT NULL,
        ye_session TEXT,
        turns INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        requeued INTEGER NOT NULL DEFAULT 0,
        auto INTEGER NOT NULL DEFAULT 0,
        hold_until TEXT,
        hold_done INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO build_new (id, proposal_id, project_id, branch, status, started_at, finished_at, error, summary, branches, problems, model, ye_session, turns, input_tokens, output_tokens, requeued, auto)
        SELECT id, proposal_id, project_id, branch, status, started_at, finished_at, error, summary, branches, problems, model, ye_session, turns, input_tokens, output_tokens, requeued, auto FROM build;
    DROP TABLE build;
    ALTER TABLE build_new RENAME TO build;
    CREATE TABLE stash (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        build_id INTEGER REFERENCES build(id) ON DELETE SET NULL,
        repo TEXT NOT NULL,
        sha TEXT NOT NULL,
        message TEXT NOT NULL,
        branch TEXT NOT NULL,
        created_at TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'aside' CHECK (state IN ('aside', 'kept', 'back', 'conflict', 'gone')),
        error TEXT
    );`,
    // A project you switched off: Timothy leaves it alone, no dreams and no builds
    `ALTER TABLE project ADD COLUMN off INTEGER NOT NULL DEFAULT 0`,
    // Talk to Timothy: conversations, their messages (a reply with the tools it used, compact)
    // and what he did for you, with what undoes it
    `CREATE TABLE talk_conversation (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at TEXT NOT NULL
    );
    CREATE TABLE talk_message (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id INTEGER NOT NULL REFERENCES talk_conversation(id) ON DELETE CASCADE,
        at TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('you', 'timothy')),
        text TEXT NOT NULL,
        page TEXT,
        tools TEXT NOT NULL DEFAULT '[]',
        error TEXT
    );
    CREATE TABLE talk_action (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id INTEGER NOT NULL REFERENCES talk_message(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        undo TEXT,
        undone_at TEXT
    );`,
    // The intro to working on his own: a message only the model sees (what the harness tells
    // him to open with), and a week he proposes, shown under his reply
    `ALTER TABLE talk_message ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE talk_message ADD COLUMN schedule TEXT;`,
    // What a project is: a summary the summarizer wrote from its central files (with a hash of
    // what it read, and the owner's notes it was written with), and the owner's own notes,
    // which rewrites never touch
    `CREATE TABLE project_summary (
        project_id INTEGER PRIMARY KEY REFERENCES project(id) ON DELETE CASCADE,
        summary TEXT,
        gist TEXT,
        written_at TEXT,
        files_hash TEXT,
        written_with_notes TEXT,
        model TEXT,
        owner_notes TEXT NOT NULL DEFAULT '',
        notes_at TEXT
    )`,
    // Which project a model call was for, and whether Timothy did it on his own: the daily
    // token budget per project counts these
    `ALTER TABLE llm_call ADD COLUMN project_id INTEGER;
    ALTER TABLE llm_call ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX llm_call_at ON llm_call (at);`,
    // Reviews: a finished build waits for your answer (approve: Ye merges it; decline; change:
    // the same branch reworked with your comment), and the project's next build waits for it.
    // Builds already done and not decided become reviews; the minute tick then finds the ones
    // you merged yourself. A rework build points at the review it answers, with your comment.
    `CREATE TABLE review (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        build_id INTEGER NOT NULL UNIQUE REFERENCES build(id) ON DELETE CASCADE,
        proposal_id INTEGER NOT NULL REFERENCES proposal(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'merging', 'approved', 'declined', 'changed', 'reworked')),
        created_at TEXT NOT NULL,
        decided_at TEXT,
        decided_by TEXT,
        comment TEXT,
        note TEXT,
        report TEXT,
        pushed INTEGER NOT NULL DEFAULT 0,
        branch_state TEXT
    );
    INSERT INTO review (build_id, proposal_id, project_id, state, created_at)
        SELECT id, proposal_id, project_id, 'waiting', COALESCE(finished_at, started_at) FROM build
        WHERE status = 'done' AND id IN (SELECT MAX(id) FROM build GROUP BY proposal_id)
        AND proposal_id IN (SELECT id FROM proposal WHERE status = 'go');
    ALTER TABLE build ADD COLUMN review_id INTEGER;
    ALTER TABLE build ADD COLUMN comment TEXT;`,
    // The weekly presentation: one HTML file per week (<home>/decks/week-<id>.html), made when
    // the week's freeze opens or when you ask. `made_at`: when the file there was made; making
    // it again keeps the old file until the new one is written.
    `CREATE TABLE deck (
        week_id INTEGER PRIMARY KEY,
        state TEXT NOT NULL CHECK (state IN ('making', 'ready', 'failed')),
        started_at TEXT NOT NULL,
        made_at TEXT,
        slides INTEGER NOT NULL DEFAULT 0,
        note TEXT
    )`,
];

export interface Deck {
    readonly weekId: number;
    readonly state: "making" | "ready" | "failed";
    readonly startedAt: string;
    readonly madeAt: string | null;
    readonly slides: number;
    // Why it failed, or what's missing from it (the words are plain when the model didn't answer)
    readonly note: string | null;
}

const toDeck = (r: Record<string, unknown>): Deck => ({
    weekId: r.week_id as number,
    state: r.state as Deck["state"],
    startedAt: r.started_at as string,
    madeAt: (r.made_at as string | null) ?? null,
    slides: r.slides as number,
    note: (r.note as string | null) ?? null,
});

export type ProposalKind = "fix" | "feature" | "business";
export type ProposalSize = "XS" | "S" | "M" | "L";
// open: not decided yet · deferred: you said not this week · go: to be built · vetoed: dropped
export type ProposalStatus = "open" | "deferred" | "go" | "vetoed";

export interface Freeze {
    readonly id: number;
    readonly openedAt: string;
    readonly closesAt: string;
    readonly closedAt: string | null;
    readonly closedBy: "you" | "auto" | null;
}

export interface NewProject {
    readonly name: string;
    readonly codeFolders: readonly string[];
    readonly docFolders: readonly string[];
    readonly people: readonly string[];
}

export interface Project extends NewProject {
    readonly id: number;
    readonly createdAt: string;
    // Switched off: Timothy leaves it alone
    readonly off: boolean;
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
    // Timothy started it on his own
    readonly auto: boolean;
}

export interface NewProposal {
    readonly title: string;
    readonly what: string;
    readonly why: string;
    readonly kind: ProposalKind;
    readonly size: ProposalSize;
    // Can't wait for the next freeze: something broken, or money
    readonly urgent: boolean;
}

export interface Proposal extends NewProposal {
    readonly id: number;
    readonly projectId: number;
    readonly dreamRunId: number;
    readonly createdAt: string;
    readonly status: ProposalStatus;
    readonly deferrals: number;
    readonly decidedAt: string | null;
    // "you", or "bar" when the project's bar let it through at a freeze's close
    readonly decidedBy: "you" | "bar" | null;
}

export interface NewBuild {
    readonly proposalId: number;
    readonly projectId: number;
    // The branch name Ye was asked to use
    readonly branch: string;
    readonly model: string;
    // Timothy started it on his own
    readonly auto?: boolean;
    // A rework: the review you sent back, and your comment on it
    readonly reviewId?: number | null;
    readonly comment?: string | null;
}

// waiting: for your answer · merging: you approved, Ye merges it · approved: merged ·
// declined: dropped · changed: sent back, the next build reworks it · reworked: that rework
// is done and is a review of its own
export type ReviewState = "waiting" | "merging" | "approved" | "declined" | "changed" | "reworked";

/** A finished build waiting for (or past) your answer */
export interface Review {
    readonly id: number;
    readonly buildId: number;
    readonly proposalId: number;
    readonly projectId: number;
    readonly state: ReviewState;
    readonly createdAt: string;
    readonly decidedAt: string | null;
    // you, auto (after the hours you set), outside (you merged or deleted it yourself)
    readonly decidedBy: "you" | "auto" | "outside" | null;
    // Your comment when you sent it back
    readonly comment: string | null;
    // What went wrong last time, or what happened, in plain words
    readonly note: string | null;
    // Ye's report of the merge
    readonly report: string | null;
    readonly pushed: boolean;
    // After a decline with "Delete the branch too"
    readonly branchState: "deleting" | "deleted" | "failed" | null;
}

const toReview = (r: Record<string, unknown>): Review => ({
    id: r.id as number,
    buildId: r.build_id as number,
    proposalId: r.proposal_id as number,
    projectId: r.project_id as number,
    state: r.state as ReviewState,
    createdAt: r.created_at as string,
    decidedAt: (r.decided_at as string | null) ?? null,
    decidedBy: (r.decided_by as Review["decidedBy"]) ?? null,
    comment: (r.comment as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    report: (r.report as string | null) ?? null,
    pushed: r.pushed === 1,
    branchState: (r.branch_state as Review["branchState"]) ?? null,
});

const REVIEW_COLUMNS: Record<string, string> = {
    state: "state",
    decidedAt: "decided_at",
    decidedBy: "decided_by",
    comment: "comment",
    note: "note",
    report: "report",
    pushed: "pushed",
    branchState: "branch_state",
};

/** A branch Ye made or moved in one repo, and how many commits it has over where that repo stood */
export interface BuiltBranch {
    readonly repo: string;
    readonly branch: string;
    readonly base: string;
    readonly commits: number;
    // A branch that was there before the build
    readonly existed: boolean;
}

/** How long you need a project after pausing his build there: until a time, or until you're done in it */
export interface Hold {
    readonly until: string | null;
    readonly done: boolean;
}

/** Your uncommitted changes a build set aside with git stash */
export interface Stash {
    readonly id: number;
    readonly projectId: number;
    readonly buildId: number | null;
    readonly repo: string;
    // The stash's commit: which entry it is, wherever it moved in the list
    readonly sha: string;
    readonly message: string;
    // The branch you were on, where they go back
    readonly branch: string;
    readonly createdAt: string;
    readonly state: "aside" | "kept" | "back" | "conflict" | "gone";
    readonly error: string | null;
}

export interface Build extends NewBuild {
    readonly id: number;
    // paused: parked until `hold` is over, then it continues
    readonly status: "running" | "done" | "failed" | "paused";
    readonly startedAt: string;
    readonly finishedAt: string | null;
    readonly error: string | null;
    // Ye's own account of what it built and how to try it
    readonly summary: string | null;
    readonly branches: readonly BuiltBranch[];
    // What the harness found wrong afterwards, in plain words
    readonly problems: readonly string[];
    readonly yeSession: string | null;
    readonly turns: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly requeued: boolean;
    readonly hold: Hold;
    readonly reviewId: number | null;
    readonly comment: string | null;
}

export interface BuildResult {
    readonly ok: boolean;
    readonly error?: string;
    readonly summary?: string;
    readonly branches: readonly BuiltBranch[];
    readonly problems: readonly string[];
    readonly yeSession?: string;
    readonly turns: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
}

const toBuild = (r: Record<string, unknown>): Build => ({
    id: r.id as number,
    proposalId: r.proposal_id as number,
    projectId: r.project_id as number,
    branch: r.branch as string,
    model: r.model as string,
    status: r.status as Build["status"],
    startedAt: r.started_at as string,
    finishedAt: (r.finished_at as string | null) ?? null,
    error: (r.error as string | null) ?? null,
    summary: (r.summary as string | null) ?? null,
    branches: JSON.parse(r.branches as string) as BuiltBranch[],
    problems: JSON.parse(r.problems as string) as string[],
    yeSession: (r.ye_session as string | null) ?? null,
    turns: r.turns as number,
    inputTokens: r.input_tokens as number,
    outputTokens: r.output_tokens as number,
    requeued: r.requeued === 1,
    auto: r.auto === 1,
    hold: { until: (r.hold_until as string | null) ?? null, done: r.hold_done === 1 },
    reviewId: (r.review_id as number | null) ?? null,
    comment: (r.comment as string | null) ?? null,
});

const toStash = (r: Record<string, unknown>): Stash => ({
    id: r.id as number,
    projectId: r.project_id as number,
    buildId: (r.build_id as number | null) ?? null,
    repo: r.repo as string,
    sha: r.sha as string,
    message: r.message as string,
    branch: r.branch as string,
    createdAt: r.created_at as string,
    state: r.state as Stash["state"],
    error: (r.error as string | null) ?? null,
});

const now = (): string => new Date().toISOString();

// Everything but the transcript, which can be large and is read on its own
const DREAM_RUN_COLUMNS = "id, project_id, status, started_at, finished_at, error, turns, input_tokens, output_tokens, auto";

const toProposal = (r: Record<string, unknown>): Proposal => ({
    id: r.id as number,
    projectId: r.project_id as number,
    dreamRunId: r.dream_run_id as number,
    title: r.title as string,
    what: r.what as string,
    why: r.why as string,
    kind: r.kind as ProposalKind,
    size: r.size as ProposalSize,
    urgent: r.urgent === 1,
    status: r.status as ProposalStatus,
    deferrals: r.deferrals as number,
    decidedAt: (r.decided_at as string | null) ?? null,
    decidedBy: (r.decided_by as Proposal["decidedBy"]) ?? null,
    createdAt: r.created_at as string,
});

const toFreeze = (r: Record<string, unknown>): Freeze => ({
    id: r.id as number,
    openedAt: r.opened_at as string,
    closesAt: r.closes_at as string,
    closedAt: (r.closed_at as string | null) ?? null,
    closedBy: (r.closed_by as Freeze["closedBy"]) ?? null,
});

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
    auto: r.auto === 1,
});

/** A tool a Talk reply used, kept short */
export interface TalkToolCall {
    readonly name: string;
    readonly input: unknown;
    readonly result: string;
    readonly error?: boolean;
}

/** Something Timothy did for you in Talk; `undo` is what reverses it, when anything does */
export interface TalkAction {
    readonly id: number;
    readonly messageId: number;
    readonly text: string;
    readonly undo: unknown;
    readonly undoneAt: string | null;
}

export interface TalkMessage {
    readonly id: number;
    readonly conversationId: number;
    readonly at: string;
    readonly role: "you" | "timothy";
    readonly text: string;
    // What you were looking at when you sent it
    readonly page: unknown;
    readonly tools: readonly TalkToolCall[];
    readonly error: string | null;
    readonly actions: readonly TalkAction[];
    // Only the model sees it
    readonly hidden: boolean;
    // A week he proposed with this reply
    readonly schedule: unknown;
}

const toTalkAction = (r: Record<string, unknown>): TalkAction => ({
    id: r.id as number,
    messageId: r.message_id as number,
    text: r.text as string,
    undo: r.undo ? JSON.parse(r.undo as string) : null,
    undoneAt: (r.undone_at as string | null) ?? null,
});

/** What a project is, as the summarizer wrote it, and the owner's own notes next to it */
export interface ProjectSummary {
    readonly projectId: number;
    readonly summary: string | null;
    // One sentence, for lists
    readonly gist: string | null;
    readonly writtenAt: string | null;
    // A hash of the central files the summary was written from
    readonly filesHash: string | null;
    // The owner's notes as they were when it was written
    readonly writtenWithNotes: string | null;
    readonly model: string | null;
    // The owner's words: ground truth, never rewritten
    readonly ownerNotes: string;
    readonly notesAt: string | null;
}

export interface LlmCallRecord {
    readonly purpose: string;
    readonly model: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly durationMs: number;
    readonly ok: boolean;
    // The project it was for, if any; `auto`: part of work Timothy started on his own
    readonly projectId?: number | null;
    readonly auto?: boolean;
}

/** Tokens used for a project since a time, his own and yours apart */
export interface ProjectTokens {
    readonly projectId: number;
    readonly auto: boolean;
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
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
                `INSERT INTO llm_call (at, purpose, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms, ok, project_id, auto)
                 VALUES ($at, $purpose, $model, $input, $output, $cacheRead, $cacheWrite, $duration, $ok, $projectId, $auto)`,
            )
            .run({
                projectId: call.projectId ?? null,
                auto: call.auto ? 1 : 0,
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
        const row = this.db.query("SELECT id, name, created_at, off FROM project WHERE id = $id").get({ id }) as
            | { id: number; name: string; created_at: string; off: number }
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
            off: row.off === 1,
            codeFolders: folders.filter((f) => f.kind === "code").map((f) => f.path),
            docFolders: folders.filter((f) => f.kind === "docs").map((f) => f.path),
            people: people.map((p) => p.name),
        };
    }

    listProjects(): Project[] {
        const ids = this.db.query("SELECT id FROM project ORDER BY name COLLATE NOCASE").all() as { id: number }[];
        return ids.map(({ id }) => this.getProject(id)!);
    }

    setProjectOff(id: number, off: boolean): void {
        this.db.query("UPDATE project SET off = $off WHERE id = $id").run({ id, off: off ? 1 : 0 });
    }

    /** The projects switched off */
    offProjects(): Set<number> {
        return new Set((this.db.query("SELECT id FROM project WHERE off = 1").all() as { id: number }[]).map((r) => r.id));
    }

    startDreamRun(projectId: number, auto = false): DreamRun {
        const { id } = this.db
            .query("INSERT INTO dream_run (project_id, status, started_at, auto) VALUES ($projectId, 'running', $at, $auto) RETURNING id")
            .get({ projectId, at: now(), auto: auto ? 1 : 0 }) as { id: number };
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
                `INSERT INTO proposal (project_id, dream_run_id, title, what, why, kind, size, urgent, created_at)
                 VALUES ($projectId, $runId, $title, $what, $why, $kind, $size, $urgent, $at)`,
            );
            for (const p of result.proposals) {
                insert.run({ projectId: run.projectId, runId: id, title: p.title, what: p.what, why: p.why, kind: p.kind, size: p.size, urgent: p.urgent ? 1 : 0, at: now() });
            }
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
        return (this.db.query("SELECT * FROM proposal WHERE project_id = $projectId ORDER BY id DESC").all({ projectId }) as Record<string, unknown>[]).map(toProposal);
    }

    getProposal(id: number): Proposal | null {
        const row = this.db.query("SELECT * FROM proposal WHERE id = $id").get({ id }) as Record<string, unknown> | null;
        return row ? toProposal(row) : null;
    }

    /** Every proposal in one of these states, across projects */
    proposalsWithStatus(statuses: readonly ProposalStatus[]): Proposal[] {
        const list = statuses.map((s) => `'${s}'`).join(", ");
        return (this.db.query(`SELECT * FROM proposal WHERE status IN (${list}) ORDER BY id`).all() as Record<string, unknown>[]).map(toProposal);
    }

    /** Proposals decided since `since` (the current freeze's opening), across projects */
    proposalsDecidedSince(since: string): Proposal[] {
        return (this.db.query("SELECT * FROM proposal WHERE decided_at >= $since ORDER BY id").all({ since }) as Record<string, unknown>[]).map(toProposal);
    }

    decide(id: number, status: ProposalStatus, by: "you" | "bar" | null): void {
        this.db
            .query(
                `UPDATE proposal SET status = $status, decided_at = $at, decided_by = $by,
                 deferrals = deferrals + (CASE WHEN $status = 'deferred' AND status != 'deferred' THEN 1 ELSE 0 END)
                 WHERE id = $id`,
            )
            .run({ id, status, at: by ? now() : null, by });
    }

    /** Replaces what a proposal says and its labels; its decision stays */
    reviseProposal(id: number, p: NewProposal): Proposal | null {
        this.db
            .query("UPDATE proposal SET title = $title, what = $what, why = $why, kind = $kind, size = $size, urgent = $urgent WHERE id = $id")
            .run({ id, title: p.title, what: p.what, why: p.why, kind: p.kind, size: p.size, urgent: p.urgent ? 1 : 0 });
        return this.getProposal(id);
    }

    setUrgent(id: number, urgent: boolean): void {
        this.db.query("UPDATE proposal SET urgent = $urgent WHERE id = $id").run({ id, urgent: urgent ? 1 : 0 });
    }

    openFreeze(): Freeze | null {
        const row = this.db.query("SELECT * FROM freeze WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1").get() as Record<string, unknown> | null;
        return row ? toFreeze(row) : null;
    }

    lastFreeze(): Freeze | null {
        const row = this.db.query("SELECT * FROM freeze ORDER BY id DESC LIMIT 1").get() as Record<string, unknown> | null;
        return row ? toFreeze(row) : null;
    }

    recentFreezes(limit: number): Freeze[] {
        return (this.db.query("SELECT * FROM freeze ORDER BY id DESC LIMIT $limit").all({ limit }) as Record<string, unknown>[]).map(toFreeze);
    }

    /** Every freeze, oldest first: their openings are where the weeks begin */
    freezesInOrder(): Freeze[] {
        return (this.db.query("SELECT * FROM freeze ORDER BY opened_at, id").all() as Record<string, unknown>[]).map(toFreeze);
    }

    /** When Timothy first dreamt or built anything; null before that */
    firstWorkAt(): string | null {
        const row = this.db.query("SELECT MIN(at) AS at FROM (SELECT MIN(started_at) AS at FROM dream_run UNION ALL SELECT MIN(started_at) FROM build)").get() as { at: string | null };
        return row.at ?? null;
    }

    /** Proposals dreamt from `since` until before `until` (null: now) */
    proposalsCreatedBetween(since: string, until: string | null): Proposal[] {
        return (
            this.db.query("SELECT * FROM proposal WHERE created_at >= $since AND ($until IS NULL OR created_at < $until) ORDER BY id").all({ since, until }) as Record<string, unknown>[]
        ).map(toProposal);
    }

    /** Proposals decided from `since` until before `until` (null: now) */
    proposalsDecidedBetween(since: string, until: string | null): Proposal[] {
        return (
            this.db.query("SELECT * FROM proposal WHERE decided_at >= $since AND ($until IS NULL OR decided_at < $until) ORDER BY id").all({ since, until }) as Record<string, unknown>[]
        ).map(toProposal);
    }

    /** Builds that ended in the span, and unfinished ones begun in it */
    buildsBetween(since: string, until: string | null): Build[] {
        return (
            this.db
                .query(
                    `SELECT * FROM build WHERE (finished_at IS NOT NULL AND finished_at >= $since AND ($until IS NULL OR finished_at < $until))
                     OR (finished_at IS NULL AND started_at >= $since AND ($until IS NULL OR started_at < $until)) ORDER BY id`,
                )
                .all({ since, until }) as Record<string, unknown>[]
        ).map(toBuild);
    }

    /** Dreams begun in the span */
    dreamRunsBetween(since: string, until: string | null): DreamRun[] {
        return (
            this.db
                .query(`SELECT ${DREAM_RUN_COLUMNS} FROM dream_run WHERE started_at >= $since AND ($until IS NULL OR started_at < $until) ORDER BY id`)
                .all({ since, until }) as Record<string, unknown>[]
        ).map(toDreamRun);
    }

    startFreeze(openedAt: string, closesAt: string): Freeze {
        const { id } = this.db.query("INSERT INTO freeze (opened_at, closes_at) VALUES ($openedAt, $closesAt) RETURNING id").get({ openedAt, closesAt }) as { id: number };
        return toFreeze(this.db.query("SELECT * FROM freeze WHERE id = $id").get({ id }) as Record<string, unknown>);
    }

    extendFreeze(id: number, closesAt: string): void {
        this.db.query("UPDATE freeze SET closes_at = $closesAt WHERE id = $id").run({ id, closesAt });
    }

    endFreeze(id: number, by: "you" | "auto"): void {
        this.db.query("UPDATE freeze SET closed_at = $at, closed_by = $by WHERE id = $id").run({ id, at: now(), by });
    }

    getState(key: string): string | null {
        return (this.db.query("SELECT value FROM state WHERE key = $key").get({ key }) as { value: string } | null)?.value ?? null;
    }

    setState(key: string, value: string | null): void {
        if (value === null) this.db.query("DELETE FROM state WHERE key = $key").run({ key });
        else this.db.query("INSERT INTO state (key, value) VALUES ($key, $value) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run({ key, value });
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

    startBuild(b: NewBuild): Build {
        const { id } = this.db
            .query(
                `INSERT INTO build (proposal_id, project_id, branch, model, status, started_at, auto, review_id, comment)
                 VALUES ($proposalId, $projectId, $branch, $model, 'running', $at, $auto, $reviewId, $comment) RETURNING id`,
            )
            .get({
                proposalId: b.proposalId,
                projectId: b.projectId,
                branch: b.branch,
                model: b.model,
                at: now(),
                auto: b.auto ? 1 : 0,
                reviewId: b.reviewId ?? null,
                comment: b.comment ?? null,
            }) as { id: number };
        return this.getBuild(id)!;
    }

    /** A finished build becomes a review waiting for you */
    addReview(buildId: number): Review {
        const b = this.getBuild(buildId)!;
        const { id } = this.db
            .query("INSERT INTO review (build_id, proposal_id, project_id, state, created_at) VALUES ($buildId, $proposalId, $projectId, 'waiting', $at) RETURNING id")
            .get({ buildId, proposalId: b.proposalId, projectId: b.projectId, at: b.finishedAt ?? now() }) as { id: number };
        return this.getReview(id)!;
    }

    getReview(id: number): Review | null {
        const row = this.db.query("SELECT * FROM review WHERE id = $id").get({ id }) as Record<string, unknown> | null;
        return row ? toReview(row) : null;
    }

    reviewOfBuild(buildId: number): Review | null {
        const row = this.db.query("SELECT * FROM review WHERE build_id = $buildId").get({ buildId }) as Record<string, unknown> | null;
        return row ? toReview(row) : null;
    }

    /** Reviews in these states, oldest first */
    reviews(states: readonly ReviewState[]): Review[] {
        const list = states.map((s) => `'${s}'`).join(", ");
        return (this.db.query(`SELECT * FROM review WHERE state IN (${list}) ORDER BY id`).all() as Record<string, unknown>[]).map(toReview);
    }

    /** Answered reviews, newest answer first */
    reviewsDecided(limit: number): Review[] {
        return (this.db.query("SELECT * FROM review WHERE decided_at IS NOT NULL AND state NOT IN ('waiting', 'merging') ORDER BY decided_at DESC, id DESC LIMIT $limit").all({ limit }) as Record<string, unknown>[]).map(
            toReview,
        );
    }

    /** Reviews answered from `since` until before `until` (null: now) */
    reviewsDecidedBetween(since: string, until: string | null): Review[] {
        return (
            this.db
                .query("SELECT * FROM review WHERE decided_at >= $since AND ($until IS NULL OR decided_at < $until) AND state NOT IN ('waiting', 'merging') ORDER BY decided_at, id")
                .all({ since, until }) as Record<string, unknown>[]
        ).map(toReview);
    }

    reviewsOfProject(projectId: number): Review[] {
        return (this.db.query("SELECT * FROM review WHERE project_id = $projectId ORDER BY id DESC").all({ projectId }) as Record<string, unknown>[]).map(toReview);
    }

    updateReview(id: number, patch: Partial<Pick<Review, "state" | "decidedAt" | "decidedBy" | "comment" | "note" | "report" | "pushed" | "branchState">>): Review {
        const entries = Object.entries(patch).filter(([k]) => k in REVIEW_COLUMNS);
        if (entries.length) {
            const sets = entries.map(([k]) => `${REVIEW_COLUMNS[k]} = $${k}`).join(", ");
            const values = Object.fromEntries(entries.map(([k, v]) => [k, typeof v === "boolean" ? (v ? 1 : 0) : (v ?? null)]));
            this.db.query(`UPDATE review SET ${sets} WHERE id = $id`).run({ ...values, id } as Record<string, string | number | null>);
        }
        return this.getReview(id)!;
    }

    finishBuild(id: number, r: BuildResult): Build {
        return this.endBuild(id, r.ok ? "done" : "failed", r, null);
    }

    /** Paused: parked with Ye's session until `hold` is over */
    parkBuild(id: number, r: BuildResult, hold: Hold): Build {
        return this.endBuild(id, "paused", r, hold);
    }

    private endBuild(id: number, status: Build["status"], r: BuildResult, hold: Hold | null): Build {
        this.db
            .query(
                `UPDATE build SET status = $status, finished_at = $at, error = $error, summary = $summary, branches = $branches,
                 problems = $problems, ye_session = $session, turns = $turns, input_tokens = $input, output_tokens = $output,
                 hold_until = $holdUntil, hold_done = $holdDone WHERE id = $id`,
            )
            .run({
                id,
                status,
                holdUntil: hold?.until ?? null,
                holdDone: hold?.done ? 1 : 0,
                at: now(),
                error: r.error ?? null,
                summary: r.summary ?? null,
                branches: JSON.stringify(r.branches),
                problems: JSON.stringify(r.problems),
                session: r.yeSession ?? null,
                turns: r.turns,
                input: r.inputTokens,
                output: r.outputTokens,
            });
        return this.getBuild(id)!;
    }

    getBuild(id: number): Build | null {
        const row = this.db.query("SELECT * FROM build WHERE id = $id").get({ id }) as Record<string, unknown> | null;
        return row ? toBuild(row) : null;
    }

    builds(projectId: number, limit = 20): Build[] {
        return (this.db.query("SELECT * FROM build WHERE project_id = $projectId ORDER BY id DESC LIMIT $limit").all({ projectId, limit }) as Record<string, unknown>[]).map(toBuild);
    }

    /** Dreams that came back with ideas after `since` */
    dreamRunsDoneSince(since: string): DreamRun[] {
        return (this.db.query(`SELECT ${DREAM_RUN_COLUMNS} FROM dream_run WHERE status = 'done' AND finished_at > $since ORDER BY id`).all({ since }) as Record<string, unknown>[]).map(toDreamRun);
    }

    proposalsOfRun(dreamRunId: number): Proposal[] {
        return (this.db.query("SELECT * FROM proposal WHERE dream_run_id = $dreamRunId ORDER BY id").all({ dreamRunId }) as Record<string, unknown>[]).map(toProposal);
    }

    buildsDoneSince(since: string): Build[] {
        return (this.db.query("SELECT * FROM build WHERE status = 'done' AND finished_at > $since ORDER BY id").all({ since }) as Record<string, unknown>[]).map(toBuild);
    }

    /** Each proposal's newest build */
    latestBuilds(): Build[] {
        return (this.db.query("SELECT * FROM build WHERE id IN (SELECT MAX(id) FROM build GROUP BY proposal_id) ORDER BY id").all() as Record<string, unknown>[]).map(toBuild);
    }

    latestBuild(proposalId: number): Build | null {
        const row = this.db.query("SELECT * FROM build WHERE proposal_id = $proposalId ORDER BY id DESC LIMIT 1").get({ proposalId }) as Record<string, unknown> | null;
        return row ? toBuild(row) : null;
    }

    addStash(s: Omit<Stash, "id" | "createdAt" | "state" | "error">): Stash {
        const { id } = this.db
            .query(
                `INSERT INTO stash (project_id, build_id, repo, sha, message, branch, created_at)
                 VALUES ($projectId, $buildId, $repo, $sha, $message, $branch, $at) RETURNING id`,
            )
            .get({ projectId: s.projectId, buildId: s.buildId, repo: s.repo, sha: s.sha, message: s.message, branch: s.branch, at: now() }) as { id: number };
        return this.getStash(id)!;
    }

    getStash(id: number): Stash | null {
        const row = this.db.query("SELECT * FROM stash WHERE id = $id").get({ id }) as Record<string, unknown> | null;
        return row ? toStash(row) : null;
    }

    stashes(states: readonly Stash["state"][]): Stash[] {
        const list = states.map((s) => `'${s}'`).join(", ");
        return (this.db.query(`SELECT * FROM stash WHERE state IN (${list}) ORDER BY id`).all() as Record<string, unknown>[]).map(toStash);
    }

    setStashState(id: number, state: Stash["state"], error: string | null = null): void {
        this.db.query("UPDATE stash SET state = $state, error = $error WHERE id = $id").run({ id, state, error });
    }

    runningBuild(): Build | null {
        const row = this.db.query("SELECT * FROM build WHERE status = 'running' ORDER BY id DESC LIMIT 1").get() as Record<string, unknown> | null;
        return row ? toBuild(row) : null;
    }

    runningDreams(): DreamRun[] {
        return (this.db.query(`SELECT ${DREAM_RUN_COLUMNS} FROM dream_run WHERE status = 'running' ORDER BY id`).all() as Record<string, unknown>[]).map(toDreamRun);
    }

    /** Sends a failed build's proposal back to the queue; false when it isn't a failed build */
    requeueBuild(id: number): boolean {
        return this.db.query("UPDATE build SET requeued = 1 WHERE id = $id AND status = 'failed'").run({ id }).changes > 0;
    }

    // A merge or branch deletion cut off by an engine that stopped: it waits for you again, saying so
    failInterruptedReviews(): void {
        this.db.query("UPDATE review SET state = 'waiting', note = 'The app closed while it was being merged; look at the repository before you approve it again.' WHERE state = 'merging'").run();
        this.db.query("UPDATE review SET branch_state = 'failed', note = 'The app closed while its branch was being deleted.' WHERE branch_state = 'deleting'").run();
    }

    // A build left 'running' by an engine that stopped mid-build never finishes on its own
    failInterruptedBuilds(): void {
        this.db.query("UPDATE build SET status = 'failed', finished_at = $at, error = 'The engine stopped during this build.' WHERE status = 'running'").run({ at: now() });
    }

    /** Builds and dreams Timothy started on his own from `since` until before `until` */
    autoStarts(since: string, until: string): number {
        const q = (table: string) =>
            (this.db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE auto = 1 AND started_at >= $since AND started_at < $until`).get({ since, until }) as { n: number }).n;
        return q("build") + q("dream_run");
    }

    /** Tokens of model calls made for a project from `since` until before `until` (ISO; none: now), per project and his own or yours */
    tokensSince(since: string, until?: string): ProjectTokens[] {
        const rows = this.db
            .query(
                `SELECT project_id, auto, SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(cache_read_tokens) AS cache_read, SUM(cache_write_tokens) AS cache_write
                 FROM llm_call WHERE at >= $since AND ($until IS NULL OR at < $until) AND project_id IS NOT NULL GROUP BY project_id, auto`,
            )
            .all({ since, until: until ?? null }) as Record<string, number>[];
        return rows.map((r) => ({ projectId: r.project_id!, auto: r.auto === 1, input: r.input!, output: r.output!, cacheRead: r.cache_read!, cacheWrite: r.cache_write! }));
    }

    /** The conversation Talk shows: the newest one, started if there's none */
    currentConversation(): number {
        const row = this.db.query("SELECT id FROM talk_conversation ORDER BY id DESC LIMIT 1").get() as { id: number } | null;
        return row?.id ?? this.newConversation();
    }

    newConversation(): number {
        return (this.db.query("INSERT INTO talk_conversation (started_at) VALUES ($at) RETURNING id").get({ at: now() }) as { id: number }).id;
    }

    addTalkMessage(m: {
        conversationId: number;
        role: TalkMessage["role"];
        text: string;
        page?: unknown;
        tools?: readonly TalkToolCall[];
        error?: string | null;
        hidden?: boolean;
        schedule?: unknown;
    }): number {
        return (
            this.db
                .query(
                    `INSERT INTO talk_message (conversation_id, at, role, text, page, tools, error, hidden, schedule)
                     VALUES ($conversationId, $at, $role, $text, $page, $tools, $error, $hidden, $schedule) RETURNING id`,
                )
                .get({
                    conversationId: m.conversationId,
                    at: now(),
                    role: m.role,
                    text: m.text,
                    page: m.page == null ? null : JSON.stringify(m.page),
                    tools: JSON.stringify(m.tools ?? []),
                    error: m.error ?? null,
                    hidden: m.hidden ? 1 : 0,
                    schedule: m.schedule == null ? null : JSON.stringify(m.schedule),
                }) as { id: number }
        ).id;
    }

    setTalkSchedule(messageId: number, schedule: unknown): void {
        this.db.query("UPDATE talk_message SET schedule = $schedule WHERE id = $id").run({ id: messageId, schedule: JSON.stringify(schedule) });
    }

    addTalkAction(messageId: number, text: string, undo: unknown): void {
        this.db.query("INSERT INTO talk_action (message_id, text, undo) VALUES ($messageId, $text, $undo)").run({ messageId, text, undo: undo == null ? null : JSON.stringify(undo) });
    }

    /** A conversation's newest messages, oldest first, each with its actions */
    talkMessages(conversationId: number, limit = 200): TalkMessage[] {
        const rows = (this.db.query("SELECT * FROM talk_message WHERE conversation_id = $conversationId ORDER BY id DESC LIMIT $limit").all({ conversationId, limit }) as Record<string, unknown>[]).reverse();
        const actions = (
            this.db
                .query("SELECT talk_action.* FROM talk_action JOIN talk_message ON talk_message.id = talk_action.message_id WHERE conversation_id = $conversationId ORDER BY talk_action.id")
                .all({ conversationId }) as Record<string, unknown>[]
        ).map(toTalkAction);
        return rows.map((r) => ({
            id: r.id as number,
            conversationId: r.conversation_id as number,
            at: r.at as string,
            role: r.role as TalkMessage["role"],
            text: r.text as string,
            page: r.page ? JSON.parse(r.page as string) : null,
            tools: JSON.parse(r.tools as string) as TalkToolCall[],
            error: (r.error as string | null) ?? null,
            actions: actions.filter((a) => a.messageId === r.id),
            hidden: r.hidden === 1,
            schedule: r.schedule ? JSON.parse(r.schedule as string) : null,
        }));
    }

    getTalkAction(id: number): TalkAction | null {
        const row = this.db.query("SELECT * FROM talk_action WHERE id = $id").get({ id }) as Record<string, unknown> | null;
        return row ? toTalkAction(row) : null;
    }

    markTalkActionUndone(id: number): void {
        this.db.query("UPDATE talk_action SET undone_at = $at WHERE id = $id").run({ id, at: now() });
    }

    projectSummary(projectId: number): ProjectSummary | null {
        const r = this.db.query("SELECT * FROM project_summary WHERE project_id = $projectId").get({ projectId }) as Record<string, unknown> | null;
        if (!r) return null;
        return {
            projectId,
            summary: (r.summary as string | null) ?? null,
            gist: (r.gist as string | null) ?? null,
            writtenAt: (r.written_at as string | null) ?? null,
            filesHash: (r.files_hash as string | null) ?? null,
            writtenWithNotes: (r.written_with_notes as string | null) ?? null,
            model: (r.model as string | null) ?? null,
            ownerNotes: r.owner_notes as string,
            notesAt: (r.notes_at as string | null) ?? null,
        };
    }

    /** A new summary; the owner's notes stay as they are */
    saveSummary(projectId: number, s: { summary: string; gist: string; filesHash: string; writtenWithNotes: string; model: string }, at = now()): void {
        this.db
            .query(
                `INSERT INTO project_summary (project_id, summary, gist, written_at, files_hash, written_with_notes, model)
                 VALUES ($projectId, $summary, $gist, $at, $hash, $notes, $model)
                 ON CONFLICT (project_id) DO UPDATE SET summary = excluded.summary, gist = excluded.gist, written_at = excluded.written_at,
                 files_hash = excluded.files_hash, written_with_notes = excluded.written_with_notes, model = excluded.model`,
            )
            .run({ projectId, summary: s.summary, gist: s.gist, at, hash: s.filesHash, notes: s.writtenWithNotes, model: s.model });
    }

    /** The owner's notes; the summary stays as it is */
    setOwnerNotes(projectId: number, notes: string): void {
        this.db
            .query(
                `INSERT INTO project_summary (project_id, owner_notes, notes_at) VALUES ($projectId, $notes, $at)
                 ON CONFLICT (project_id) DO UPDATE SET owner_notes = excluded.owner_notes, notes_at = excluded.notes_at`,
            )
            .run({ projectId, notes, at: now() });
    }

    getDeck(weekId: number): Deck | null {
        const r = this.db.query("SELECT * FROM deck WHERE week_id = $weekId").get({ weekId }) as Record<string, unknown> | null;
        return r ? toDeck(r) : null;
    }

    decks(): Deck[] {
        return (this.db.query("SELECT * FROM deck ORDER BY week_id").all() as Record<string, unknown>[]).map(toDeck);
    }

    /** Starts making a week's presentation, replacing what was there */
    startDeck(weekId: number, at = now()): void {
        this.db
            .query(
                `INSERT INTO deck (week_id, state, started_at) VALUES ($weekId, 'making', $at)
                 ON CONFLICT (week_id) DO UPDATE SET state = 'making', started_at = excluded.started_at, note = NULL`,
            )
            .run({ weekId, at });
    }

    finishDeck(weekId: number, d: { ok: boolean; note: string | null; slides: number }, at = now()): void {
        this.db
            .query("UPDATE deck SET state = $state, made_at = CASE WHEN $ok THEN $at ELSE made_at END, note = $note, slides = CASE WHEN $ok THEN $slides ELSE slides END WHERE week_id = $weekId")
            .run({ weekId, state: d.ok ? "ready" : "failed", ok: d.ok ? 1 : 0, at, note: d.note, slides: d.slides });
    }

    /** A deck still being made when the engine stopped didn't get made */
    failInterruptedDecks(): void {
        this.db.query("UPDATE deck SET state = CASE WHEN made_at IS NULL THEN 'failed' ELSE 'ready' END, note = 'The engine stopped while it was being made.' WHERE state = 'making'").run();
    }

    llmCallCount(): number {
        return (this.db.query("SELECT COUNT(*) AS n FROM llm_call").get() as { n: number }).n;
    }

    close(): void {
        this.db.close();
    }
}
