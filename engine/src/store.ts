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
];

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

    llmCallCount(): number {
        return (this.db.query("SELECT COUNT(*) AS n FROM llm_call").get() as { n: number }).n;
    }

    close(): void {
        this.db.close();
    }
}
