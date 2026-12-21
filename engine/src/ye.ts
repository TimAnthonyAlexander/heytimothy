// Runs the bundled Ye headless for one job. It lives in a home of its own (YE_HOME)
// and ignores Claude Code's MCP servers, so the user's own Ye is never touched.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

export interface YeJob {
    readonly cwd: string;
    readonly prompt: string;
    readonly model: string;
    readonly effort: string;
    readonly darioBaseUrl: string;
    readonly timeoutMs: number;
    // Each tool Ye starts, as it starts it
    readonly onTool?: (name: string, args: unknown) => void;
    // Continue this Ye session (`--resume`) instead of starting a new one
    readonly resume?: string;
    // Stops Ye; the outcome then still names its session, so it can be continued
    readonly signal?: AbortSignal;
}

export interface YeOutcome {
    readonly ok: boolean;
    readonly result: string;
    readonly error?: string;
    readonly sessionId?: string;
    readonly turns: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
}

export type YeRunner = (job: YeJob) => Promise<YeOutcome>;

/** The Ye binary: set by hand, beside the engine (in the app), or the dev build */
export function findYe(): string | null {
    const given = process.env.HEYTIMOTHY_YE;
    if (given) return existsSync(given) ? given : null;
    const beside = join(dirname(process.execPath), "ye");
    if (existsSync(beside)) return beside;
    const devDir = join(import.meta.dir, "..", "..", "app", "src-tauri", "binaries");
    const dev = existsSync(devDir) ? readdirSync(devDir).find((f) => f.startsWith("ye-")) : undefined;
    return dev ? join(devDir, dev) : null;
}

const yeConfig = (job: YeJob) => ({
    defaultProvider: "dario",
    providers: { dario: { baseUrl: job.darioBaseUrl, apiKeyEnv: "DARIO_API_KEY" } },
    defaultModel: { provider: "dario", model: job.model, effort: job.effort },
    permissions: { defaultMode: "AUTO", rules: [], heuristicGating: true },
});

/** Ye's run summary is the last JSON line it prints */
export function parseSummary(stdout: string): YeOutcome | null {
    const line = stdout.trim().split("\n").at(-1);
    try {
        const s = JSON.parse(line ?? "") as Record<string, unknown>;
        if (typeof s.ok !== "boolean") return null;
        const usage = (s.usage ?? {}) as Record<string, number>;
        return {
            ok: s.ok,
            result: typeof s.result === "string" ? s.result : "",
            ...(typeof s.error === "string" ? { error: s.error } : {}),
            ...(typeof s.sessionId === "string" && s.sessionId ? { sessionId: s.sessionId } : {}),
            turns: typeof s.turns === "number" ? s.turns : 0,
            inputTokens: (usage.inputTokens ?? 0) + (usage.cachedTokens ?? 0),
            outputTokens: usage.outputTokens ?? 0,
        };
    } catch {
        return null;
    }
}

/**
 * Reads Ye's stream-json line by line, reporting each tool start as it comes. Returns
 * the output's tail, which holds the run summary (a tool result line can be huge, so
 * the whole output is not kept).
 */
export async function readEvents(stream: ReadableStream<Uint8Array>, onTool?: (name: string, args: unknown) => void): Promise<string> {
    const decoder = new TextDecoder();
    let buffer = "";
    let tail = "";
    const line = (l: string) => {
        if (!l.trim()) return;
        tail = l;
        if (!onTool || !l.includes('"tool.start"')) return;
        try {
            const e = JSON.parse(l) as { type?: string; name?: string; args?: unknown };
            if (e.type === "tool.start" && typeof e.name === "string") onTool(e.name, e.args);
        } catch {
            // A line that isn't JSON says nothing about a tool
        }
    };
    for await (const chunk of stream) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        lines.forEach(line);
    }
    line(buffer + decoder.decode());
    return tail;
}

/**
 * Ye names its session only in the summary at the end, so a stopped run's session is found
 * on disk: the newest transcript begun since `since` (ms) in a Ye project holding `cwd`
 * (`<YE_HOME>/projects/<id>/meta.json` says which folder; sessions are `sessions/<id>.jsonl`).
 */
export function findSession(yeHome: string, cwd: string, since: number): string | undefined {
    const projects = join(yeHome, "projects");
    let best: { id: string; at: number } | undefined;
    for (const dir of existsSync(projects) ? readdirSync(projects) : []) {
        try {
            const meta = JSON.parse(readFileSync(join(projects, dir, "meta.json"), "utf8")) as { originalCwd?: string };
            const root = meta.originalCwd;
            if (!root || !(cwd === root || cwd.startsWith(`${root.replace(/\/+$/, "")}/`))) continue;
            const sessions = join(projects, dir, "sessions");
            for (const f of readdirSync(sessions)) {
                if (!f.endsWith(".jsonl")) continue;
                const s = statSync(join(sessions, f));
                const at = s.birthtimeMs || s.ctimeMs;
                if (at >= since && (!best || at > best.at)) best = { id: f.slice(0, -".jsonl".length), at };
            }
        } catch {
            // Not a project folder Ye wrote
        }
    }
    return best?.id;
}

const failure = (error: string, sessionId?: string): YeOutcome => ({ ok: false, result: "", error, ...(sessionId ? { sessionId } : {}), turns: 0, inputTokens: 0, outputTokens: 0 });

export function yeRunner(home: string): YeRunner {
    return async (job) => {
        const bin = findYe();
        if (!bin) return failure("Ye isn't bundled with this build of Hey Timothy.");
        const yeHome = join(home, "ye");
        mkdirSync(yeHome, { recursive: true });
        await Bun.write(join(yeHome, "config.json"), `${JSON.stringify(yeConfig(job), null, 2)}\n`);

        const started = Date.now() - 1000;
        const resume = job.resume ? ["--resume", job.resume] : [];
        const proc = Bun.spawn([bin, "--provider", "dario", "--model", job.model, "--output-format", "stream-json", ...resume, "-p", job.prompt], {
            cwd: job.cwd,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
            env: { ...process.env, YE_HOME: yeHome, YE_NO_CLAUDE_MCP: "1", GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
        });
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            proc.kill();
        }, job.timeoutMs);
        const stop = () => proc.kill();
        job.signal?.addEventListener("abort", stop);
        const [out, err] = await Promise.all([readEvents(proc.stdout, job.onTool), new Response(proc.stderr).text(), proc.exited]);
        clearTimeout(timer);
        job.signal?.removeEventListener("abort", stop);

        if (job.signal?.aborted) return failure("Paused.", job.resume ?? findSession(yeHome, job.cwd, started));
        const minutes = Math.round(job.timeoutMs / 60_000);
        if (timedOut) return failure(`Stopped after ${minutes} minutes.`);
        return parseSummary(out) ?? failure(`Ye ended without a summary: ${(err || out).trim().slice(-500) || "no output"}`);
    };
}
