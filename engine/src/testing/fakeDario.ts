// A fake dario for tests: plays a script, one entry per request, and streams each
// reply as the Messages API's SSE events. Costs nothing and runs offline.

export type FakeBlock =
    | { type: "text"; text: string }
    | { type: "thinking"; thinking: string; signature?: string }
    | { type: "redacted_thinking"; data: string }
    | { type: "tool_use"; id: string; name: string; input: unknown };

export type FakeStep =
    | { reply: FakeBlock[]; stop_reason?: string; cutAfterBlock?: number }
    | { status: number; message: string }
    // Sends message_start, then nothing: the client's stall timer has to end it
    | { stall: true };

export interface FakeRequest {
    model: string;
    max_tokens: number;
    thinking?: { type: string; display?: string };
    output_config?: { effort: string };
    system: { text: string }[];
    tools?: { name: string }[];
    messages: { role: string; content: Record<string, unknown>[] }[];
}

const event = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

function streamFor(step: Extract<FakeStep, { reply: unknown }>, model: string): string {
    let out = event("message_start", { message: { model, usage: { input_tokens: 100, cache_read_input_tokens: 50 } } });
    step.reply.forEach((b, index) => {
        if (b.type === "text") {
            out += event("content_block_start", { index, content_block: { type: "text", text: "" } });
            out += event("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
        } else if (b.type === "thinking") {
            out += event("content_block_start", { index, content_block: { type: "thinking", thinking: "" } });
            out += event("content_block_delta", { index, delta: { type: "thinking_delta", thinking: b.thinking } });
            if (b.signature) out += event("content_block_delta", { index, delta: { type: "signature_delta", signature: b.signature } });
        } else if (b.type === "redacted_thinking") {
            out += event("content_block_start", { index, content_block: { type: "redacted_thinking", data: b.data } });
        } else {
            out += event("content_block_start", { index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
            const json = JSON.stringify(b.input);
            // Split like the real API does, so the parser has to join the pieces
            out += event("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: json.slice(0, 5) } });
            out += event("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: json.slice(5) } });
        }
        if (step.cutAfterBlock === undefined || index < step.cutAfterBlock) out += event("content_block_stop", { index });
    });
    out += event("message_delta", { delta: { stop_reason: step.stop_reason ?? (step.reply.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn") }, usage: { output_tokens: 10 } });
    out += event("message_stop", {});
    return out;
}

export class FakeDario {
    readonly server: ReturnType<typeof Bun.serve>;
    script: FakeStep[] = [];
    requests: FakeRequest[] = [];
    // What GET /usage answers; null: 404, like a dario older than the endpoint
    usage: unknown = null;
    usageReads = 0;

    constructor() {
        this.server = Bun.serve({
            port: 0,
            idleTimeout: 0,
            fetch: async (req) => {
                if (new URL(req.url).pathname === "/health") return Response.json({ status: "ok", version: "6.30.5" });
                if (new URL(req.url).pathname === "/usage") {
                    this.usageReads++;
                    return this.usage === null ? Response.json({ error: "not_found" }, { status: 404 }) : Response.json(this.usage);
                }
                const body = (await req.json()) as FakeRequest;
                this.requests.push(body);
                const step = this.script.shift() ?? { reply: [{ type: "text", text: "out of script" }] };
                if ("status" in step) return Response.json({ type: "error", error: { type: "error", message: step.message } }, { status: step.status });
                const headers = { "content-type": "text/event-stream" };
                if ("stall" in step) {
                    const stream = new ReadableStream({
                        start(c) {
                            c.enqueue(new TextEncoder().encode(event("message_start", { message: { model: body.model, usage: {} } })));
                        },
                    });
                    return new Response(stream, { headers });
                }
                return new Response(streamFor(step, body.model), { headers });
            },
        });
    }

    get url(): string {
        return `http://127.0.0.1:${this.server.port}`;
    }

    play(steps: FakeStep[]): void {
        this.script = steps;
        this.requests = [];
    }

    stop(): void {
        this.server.stop(true);
    }
}

export const toolUse = (id: string, name: string, input: unknown): FakeBlock => ({ type: "tool_use", id, name, input });
