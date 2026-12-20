import { clampEffort, thinkingSpecFor, type ClaudeEffort } from "./models.ts";

// dario rewrites any request that doesn't look like a Claude Code one into Claude
// Code's own prompt and tools, so two marker system blocks go in front (as in Ye's
// ~/ye/src/providers/dario/passthrough.ts). dario replaces block 0 with its billing
// tag; block 1 must mention the Claude Agent SDK.
const BILLING_BLOCK = "x-anthropic-billing-header: cc_entrypoint=sdk-cli;";
const CLIENT_BLOCK =
    "Hey Timothy calls the model over the Claude Agent SDK wire format: the Messages API with client-supplied tools. Each call has one focused job, stated below. The tools declared in this request are the complete set; call them by their exact names and parameters.";

export type ContentBlock =
    | { type: "text"; text: string }
    // Signed thinking, sent back exactly as received so the model keeps its reasoning
    | { type: "thinking"; thinking: string; signature: string }
    | { type: "redacted_thinking"; data: string }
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

export interface ClaudeRequest {
    readonly model: string;
    readonly system: string;
    readonly messages: readonly ChatMessage[];
    readonly tools?: readonly ToolSpec[];
    readonly maxTokens: number;
    // On: adaptive thinking at `effort`. Off: the cheapest off switch the model accepts.
    readonly thinking: boolean;
    readonly effort: ClaudeEffort;
}

// Adaptive thinking spends from max_tokens; a small budget could be gone before the first word.
const MIN_TOKENS_WITH_THINKING = 1024;

const isThinking = (b: ContentBlock) => b.type === "thinking" || b.type === "redacted_thinking";

export const withoutThinking = (messages: readonly ChatMessage[]): ChatMessage[] =>
    messages.map((m) => (m.role === "assistant" ? { role: m.role, content: m.content.filter((b) => !isThinking(b)) } : m));

export interface BuiltRequest {
    readonly body: Record<string, unknown>;
    // Whether the model thinks on this request (some can't stop)
    readonly thinkingOn: boolean;
}

export function buildRequestBody(req: ClaudeRequest): BuiltRequest {
    const spec = thinkingSpecFor(req.model);
    const body: Record<string, unknown> = { model: req.model, max_tokens: req.maxTokens, stream: true };
    let thinkingOn: boolean;

    if (req.thinking && spec.thinking === "adaptive") {
        body.thinking = spec.summarized ? { type: "adaptive", display: "summarized" } : { type: "adaptive" };
        const effort = clampEffort(req.effort, spec.efforts);
        if (effort) body.output_config = { effort };
        thinkingOn = true;
    } else if (spec.thinking === "adaptive") {
        const low = clampEffort("low", spec.efforts);
        if (low) body.output_config = { effort: low };
        if (spec.off === "disabled") body.thinking = { type: "disabled" };
        else if (spec.off === "between_tools") body.thinking = { type: "between_tools" };
        thinkingOn = spec.off === "omit";
    } else {
        thinkingOn = false;
    }
    if (thinkingOn) body.max_tokens = Math.max(req.maxTokens, MIN_TOKENS_WITH_THINKING);

    body.system = [
        { type: "text", text: BILLING_BLOCK },
        { type: "text", text: CLIENT_BLOCK },
        { type: "text", text: req.system },
    ];
    if (req.tools?.length) body.tools = req.tools;
    // A call that doesn't think must not carry thinking from one that did.
    body.messages = thinkingOn ? req.messages : withoutThinking(req.messages);
    return { body, thinkingOn };
}
