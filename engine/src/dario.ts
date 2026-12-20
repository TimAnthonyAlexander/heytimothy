// A thin Messages API client for the local dario proxy, which serves the user's
// Claude subscription. Shaped like Ye's dario provider (~/ye/src/providers/dario):
// dario rewrites any request that doesn't look like a Claude Code one into Claude
// Code's own prompt and tools, so two marker system blocks go in front. dario
// replaces block 0 with its billing tag; block 1 must mention the Claude Agent SDK.
const BILLING_BLOCK = "x-anthropic-billing-header: cc_entrypoint=sdk-cli;";
const CLIENT_BLOCK =
    "Hey Timothy calls the model over the Claude Agent SDK wire format: the Messages API. Each call has one focused job, stated below.";

export interface DarioCall {
    readonly baseUrl: string;
    readonly model: string;
    readonly system: string;
    readonly prompt: string;
    readonly maxTokens: number;
    readonly signal?: AbortSignal;
}

export interface DarioUsage {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
}

export interface DarioReply {
    readonly text: string;
    readonly model: string;
    readonly stopReason: string | null;
    readonly usage: DarioUsage;
}

export class DarioError extends Error {
    constructor(
        message: string,
        readonly status?: number,
    ) {
        super(message);
    }
}

interface MessagesResponse {
    model?: string;
    stop_reason?: string | null;
    content?: { type?: string; text?: string }[];
    usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
    };
    error?: { message?: string };
}

export const buildRequestBody = (call: DarioCall) => ({
    model: call.model,
    max_tokens: call.maxTokens,
    // Thin calls don't think: they are short and many, and thinking spends the reply budget.
    thinking: { type: "disabled" },
    system: [
        { type: "text", text: BILLING_BLOCK },
        { type: "text", text: CLIENT_BLOCK },
        { type: "text", text: call.system },
    ],
    messages: [{ role: "user", content: [{ type: "text", text: call.prompt }] }],
});

export const askDario = async (call: DarioCall): Promise<DarioReply> => {
    let res: Response;
    try {
        res = await fetch(`${call.baseUrl}/v1/messages`, {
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
            body: JSON.stringify(buildRequestBody(call)),
            signal: call.signal,
        });
    } catch (e) {
        throw new DarioError(`dario did not answer at ${call.baseUrl}: ${(e as Error).message}`);
    }
    const json = (await res.json().catch(() => ({}))) as MessagesResponse;
    if (!res.ok) {
        throw new DarioError(json.error?.message ?? `dario answered ${res.status}`, res.status);
    }
    const text = (json.content ?? [])
        .filter((b) => b.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("");
    const u = json.usage ?? {};
    return {
        text,
        model: json.model ?? call.model,
        stopReason: json.stop_reason ?? null,
        usage: {
            inputTokens: u.input_tokens ?? 0,
            outputTokens: u.output_tokens ?? 0,
            cacheReadTokens: u.cache_read_input_tokens ?? 0,
            cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
        },
    };
};

export const darioHealth = async (baseUrl: string): Promise<{ ok: boolean; version?: string; detail?: string }> => {
    try {
        const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(2000) });
        const json = (await res.json().catch(() => ({}))) as { version?: string; oauth?: string };
        return { ok: res.ok, version: json.version, detail: res.ok ? undefined : json.oauth };
    } catch {
        return { ok: false, detail: "not running" };
    }
};
