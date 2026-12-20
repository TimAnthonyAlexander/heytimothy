import type { ContentBlock } from "./request.ts";

// Reads a Messages API SSE stream into the reply's blocks (as Ye's
// ~/ye/src/providers/anthropic/stream.ts, collected instead of yielded: the harness
// has nobody watching tokens arrive).

export interface Usage {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
}

export interface Reply {
    readonly content: ContentBlock[];
    readonly model: string;
    // Anthropic's own: end_turn, tool_use, max_tokens, refusal, …
    readonly stopReason: string | null;
    readonly usage: Usage;
}

/** An `error` event inside a 200 stream (overloaded, rate limited, …) */
export class StreamError extends Error {
    constructor(
        message: string,
        readonly errorType: string,
    ) {
        super(message);
    }
}

type Partial =
    | { kind: "text"; text: string; done: boolean }
    | { kind: "thinking"; text: string; signature: string; done: boolean }
    | { kind: "redacted"; data: string; done: boolean }
    | { kind: "tool"; id: string; name: string; json: string; done: boolean };

interface SseEvent {
    type: string;
    index?: number;
    message?: { model?: string; usage?: Record<string, number> };
    content_block?: { type?: string; id?: string; name?: string; text?: string; thinking?: string; signature?: string; data?: string };
    delta?: { type?: string; text?: string; thinking?: string; signature?: string; partial_json?: string; stop_reason?: string | null };
    usage?: Record<string, number>;
    error?: { type?: string; message?: string };
}

export class StreamParser {
    private readonly blocks = new Map<number, Partial>();
    private model = "";
    private stopReason: string | null = null;
    private usage: Record<string, number> = {};

    feed(event: SseEvent): void {
        switch (event.type) {
            case "message_start":
                this.model = event.message?.model ?? this.model;
                this.usage = { ...this.usage, ...(event.message?.usage ?? {}) };
                break;
            case "content_block_start": {
                const cb = event.content_block ?? {};
                const i = event.index ?? 0;
                if (cb.type === "text") this.blocks.set(i, { kind: "text", text: cb.text ?? "", done: false });
                else if (cb.type === "thinking") this.blocks.set(i, { kind: "thinking", text: cb.thinking ?? "", signature: cb.signature ?? "", done: false });
                else if (cb.type === "redacted_thinking") this.blocks.set(i, { kind: "redacted", data: cb.data ?? "", done: false });
                else if (cb.type === "tool_use" && cb.id && cb.name) this.blocks.set(i, { kind: "tool", id: cb.id, name: cb.name, json: "", done: false });
                break;
            }
            case "content_block_delta": {
                const b = this.blocks.get(event.index ?? 0);
                const d = event.delta ?? {};
                if (!b) break;
                if (b.kind === "text" && d.type === "text_delta") b.text += d.text ?? "";
                else if (b.kind === "thinking" && d.type === "thinking_delta") b.text += d.thinking ?? "";
                else if (b.kind === "thinking" && d.type === "signature_delta") b.signature += d.signature ?? "";
                else if (b.kind === "tool" && d.type === "input_json_delta") b.json += d.partial_json ?? "";
                break;
            }
            case "content_block_stop": {
                const b = this.blocks.get(event.index ?? 0);
                if (b) b.done = true;
                break;
            }
            case "message_delta":
                if (event.delta?.stop_reason !== undefined) this.stopReason = event.delta.stop_reason;
                this.usage = { ...this.usage, ...(event.usage ?? {}) };
                break;
            case "error":
                throw new StreamError(event.error?.message ?? "the stream reported an error", event.error?.type ?? "error");
        }
    }

    finish(fallbackModel: string): Reply {
        const ordered = [...this.blocks].sort(([a], [b]) => a - b).map(([, b]) => b);
        // All of a reply's thinking or none: a block cut off before its signature can't
        // go back, and leaving out one block of a run invalidates the rest.
        const thinkingComplete = ordered.every((b) => (b.kind === "thinking" ? b.done && b.signature.length > 0 : b.kind === "redacted" ? b.done : true));
        const content: ContentBlock[] = [];
        for (const b of ordered) {
            if (b.kind === "text") {
                if (b.text.trim()) content.push({ type: "text", text: b.text });
            } else if (b.kind === "thinking") {
                if (thinkingComplete) content.push({ type: "thinking", thinking: b.text, signature: b.signature });
            } else if (b.kind === "redacted") {
                if (thinkingComplete) content.push({ type: "redacted_thinking", data: b.data });
            } else if (b.done) {
                // A tool call cut off mid-arguments never runs: half its input would read
                // to the model as its own typo, and it would try the same call again.
                try {
                    content.push({ type: "tool_use", id: b.id, name: b.name, input: b.json ? JSON.parse(b.json) : {} });
                } catch {
                    // unparsable: dropped like an unfinished one
                }
            }
        }
        const u = this.usage;
        return {
            content,
            model: this.model || fallbackModel,
            stopReason: this.stopReason,
            usage: {
                inputTokens: u.input_tokens ?? 0,
                outputTokens: u.output_tokens ?? 0,
                cacheReadTokens: u.cache_read_input_tokens ?? 0,
                cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
            },
        };
    }
}

/** The `data:` payloads of an SSE body, one parsed event at a time */
export async function* sseEvents(read: () => Promise<{ done: boolean; value?: Uint8Array }>): AsyncGenerator<SseEvent> {
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
        const { done, value } = await read();
        if (value) buffer += decoder.decode(value, { stream: true });
        let cut: number;
        while ((cut = buffer.search(/\r?\n\r?\n/)) !== -1) {
            const raw = buffer.slice(0, cut);
            buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, "");
            const data = raw
                .split(/\r?\n/)
                .filter((l) => l.startsWith("data:"))
                .map((l) => l.slice(5).trimStart())
                .join("\n");
            if (!data) continue;
            try {
                yield JSON.parse(data) as SseEvent;
            } catch {
                // a malformed event is skipped, as a browser's EventSource would
            }
        }
        if (done) return;
    }
}
