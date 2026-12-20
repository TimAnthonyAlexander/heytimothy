import type { ClaudeEffort } from "./claude/models.ts";
import { buildRequestBody, withoutThinking, type ChatMessage, type ClaudeRequest, type ContentBlock } from "./claude/request.ts";
import { sseEvents, StreamError, StreamParser, type Reply } from "./claude/stream.ts";

export type { ChatMessage, ContentBlock } from "./claude/request.ts";
export type { ToolSpec } from "./claude/request.ts";
export type { Usage as DarioUsage, Reply as DarioResponse } from "./claude/stream.ts";

// Claude through the local dario proxy, which serves the user's subscription.
// Streams every call, as Ye does: a thinking Opus call can run for minutes, and only
// a stream tells a slow model from a dead connection.

export interface DarioCall {
    readonly baseUrl: string;
    readonly model: string;
    readonly system: string;
    readonly messages: readonly ChatMessage[];
    readonly tools?: ClaudeRequest["tools"];
    readonly maxTokens: number;
    readonly thinking: boolean;
    readonly effort: ClaudeEffort;
    readonly signal?: AbortSignal;
    // No bytes for this long ends the attempt as stalled (it's retried).
    readonly stallMs?: number;
}

export class DarioError extends Error {
    constructor(
        message: string,
        readonly status?: number,
    ) {
        super(message);
    }
}

const STALL_MS = 180_000;
const GENERAL_RETRIES = 3;
const RATE_LIMIT_RETRIES = 8;

type Failure = { retry: "general" | "rate_limit" | "thinking" | "never"; message: string; status?: number; retryAfterMs?: number };

const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
    });

// A 400 refusing earlier thinking: the block was bound to another prefix or its signature is off.
const THINKING_INVALID = /signature|thinking.*(bound|invalid|modified)|bound to a different conversation/i;

const classifyHttp = (status: number, message: string, retryAfter: string | null): Failure => {
    if (status === 429) return { retry: "rate_limit", message, status, retryAfterMs: retryAfter ? Number(retryAfter) * 1000 : undefined };
    if (status >= 500 || status === 529) return { retry: "general", message, status };
    if (status === 400 && THINKING_INVALID.test(message)) return { retry: "thinking", message, status };
    return { retry: "never", message, status };
};

async function attempt(call: DarioCall, messages: readonly ChatMessage[]): Promise<Reply | Failure> {
    const { body } = buildRequestBody({ ...call, messages });
    const controller = new AbortController();
    const onAbort = () => controller.abort(call.signal?.reason);
    call.signal?.addEventListener("abort", onAbort, { once: true });
    const stallMs = call.stallMs ?? STALL_MS;
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            stalled = true;
            controller.abort();
        }, stallMs);
    };
    try {
        arm();
        const res = await fetch(`${call.baseUrl}/v1/messages`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-api-key": process.env.DARIO_API_KEY ?? "dario",
                "anthropic-version": "2023-06-01",
                // dario forwards a genuine client's user-agent; empty keeps its captured Claude Code one.
                "user-agent": "",
                // Per-consumer attribution in dario's /analytics; never forwarded upstream.
                "x-dario-consumer": "heytimothy",
            },
            body: JSON.stringify(body),
            signal: controller.signal,
        });
        if (!res.ok || !res.body) {
            const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
            return classifyHttp(res.status, json.error?.message ?? `dario answered ${res.status}`, res.headers.get("retry-after"));
        }
        const reader = res.body.getReader();
        const parser = new StreamParser();
        for await (const event of sseEvents(() => (arm(), reader.read()))) parser.feed(event);
        return parser.finish(call.model);
    } catch (e) {
        if (call.signal?.aborted) throw call.signal.reason ?? e;
        if (stalled) return { retry: "general", message: `dario stopped sending for ${Math.round(stallMs / 1000)} s` };
        if (e instanceof StreamError) {
            const retry = e.errorType === "rate_limit_error" ? "rate_limit" : e.errorType === "invalid_request_error" ? "never" : "general";
            return { retry, message: e.message };
        }
        return { retry: "general", message: `dario did not answer at ${call.baseUrl}: ${(e as Error).message}` };
    } finally {
        clearTimeout(timer);
        call.signal?.removeEventListener("abort", onAbort);
    }
}

const isReply = (r: Reply | Failure): r is Reply => "content" in r;

/** One model call with Ye's recovery: backoff on overload and rate limits, and earlier thinking dropped once if refused. */
export async function callClaude(call: DarioCall): Promise<Reply> {
    let messages = call.messages;
    let general = 0;
    let rateLimited = 0;
    let strippedThinking = false;
    for (;;) {
        const result = await attempt(call, messages);
        if (isReply(result)) return result;
        if (result.retry === "thinking" && !strippedThinking) {
            strippedThinking = true;
            messages = withoutThinking(messages);
            continue;
        }
        if (result.retry === "rate_limit" && rateLimited < RATE_LIMIT_RETRIES) {
            rateLimited++;
            await sleep(result.retryAfterMs ?? Math.min(60_000, 1000 * 2 ** rateLimited), call.signal);
            continue;
        }
        if (result.retry === "general" && general < GENERAL_RETRIES) {
            general++;
            await sleep(500 * 2 ** general, call.signal);
            continue;
        }
        throw new DarioError(result.message, result.status);
    }
}

export const textOf = (content: readonly ContentBlock[]): string =>
    content
        .filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text")
        .map((b) => b.text)
        .join("");

export const darioHealth = async (baseUrl: string): Promise<{ ok: boolean; version?: string; detail?: string }> => {
    try {
        const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(2000) });
        const json = (await res.json().catch(() => ({}))) as { version?: string; oauth?: string };
        return { ok: res.ok, version: json.version, detail: res.ok ? undefined : json.oauth };
    } catch {
        return { ok: false, detail: "not running" };
    }
};
