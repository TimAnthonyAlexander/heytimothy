// A thin Messages API client for the local dario proxy, which serves the user's
// Claude subscription. Shaped like Ye's dario provider (~/ye/src/providers/dario):
// dario rewrites any request that doesn't look like a Claude Code one into Claude
// Code's own prompt and tools, so two marker system blocks go in front. dario
// replaces block 0 with its billing tag; block 1 must mention the Claude Agent SDK.
const BILLING_BLOCK = "x-anthropic-billing-header: cc_entrypoint=sdk-cli;";
const CLIENT_BLOCK =
    "Hey Timothy calls the model over the Claude Agent SDK wire format: the Messages API with client-supplied tools. Each call has one focused job, stated below. The tools declared in this request are the complete set; call them by their exact names and parameters.";

export type ContentBlock =
    | { type: "text"; text: string }
    | { type: "tool_use"; id: string; name: string; input: unknown }
    | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export interface ChatMessage {
    readonly role: "user" | "assistant";
    readonly content: readonly ContentBlock[];
}

export interface ToolSpec {
    readonly name: string;
    readonly description: string;
    readonly input_schema: Record<string, unknown>;
}

export interface DarioRequest {
    readonly baseUrl: string;
    readonly model: string;
    readonly system: string;
    readonly messages: readonly ChatMessage[];
    readonly tools?: readonly ToolSpec[];
    readonly maxTokens: number;
    readonly signal?: AbortSignal;
}

export interface DarioUsage {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
}

export interface DarioResponse {
    readonly content: ContentBlock[];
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
    content?: ContentBlock[];
    usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
    };
    error?: { message?: string };
}

export const buildRequestBody = (req: DarioRequest) => ({
    model: req.model,
    max_tokens: req.maxTokens,
    // Harness calls don't think: they are short and many, and a tool loop with thinking
    // would have to replay signed thinking blocks (Ye does; copy that when a role needs it).
    thinking: { type: "disabled" },
    system: [
        { type: "text", text: BILLING_BLOCK },
        { type: "text", text: CLIENT_BLOCK },
        { type: "text", text: req.system },
    ],
    ...(req.tools?.length ? { tools: req.tools } : {}),
    messages: req.messages,
});

export const callDario = async (req: DarioRequest): Promise<DarioResponse> => {
    let res: Response;
    try {
        res = await fetch(`${req.baseUrl}/v1/messages`, {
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
            body: JSON.stringify(buildRequestBody(req)),
            signal: req.signal,
        });
    } catch (e) {
        throw new DarioError(`dario did not answer at ${req.baseUrl}: ${(e as Error).message}`);
    }
    const json = (await res.json().catch(() => ({}))) as MessagesResponse;
    if (!res.ok) throw new DarioError(json.error?.message ?? `dario answered ${res.status}`, res.status);
    const u = json.usage ?? {};
    return {
        content: (json.content ?? []).filter((b) => b.type === "text" || b.type === "tool_use"),
        model: json.model ?? req.model,
        stopReason: json.stop_reason ?? null,
        usage: {
            inputTokens: u.input_tokens ?? 0,
            outputTokens: u.output_tokens ?? 0,
            cacheReadTokens: u.cache_read_input_tokens ?? 0,
            cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
        },
    };
};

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
