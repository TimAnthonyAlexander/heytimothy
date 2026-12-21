import type { ClaudeEffort } from "../claude/models.ts";
import { callClaude, type ChatMessage, type ContentBlock, type DarioUsage, type ToolSpec } from "../dario.ts";
import type { Store } from "../store.ts";

// A role is one focused job: its prompt, its model, its turn budget, and the only tools
// it may call. Each run is a fresh, short-lived instance: nothing carries over between
// runs except what the harness stores.
//
// Within a run the model keeps its reasoning: every reply goes back into the next request
// exactly as it came, signed thinking included. That's valid because a run never changes
// its system prompt, its tools or an earlier message; it only appends.

export interface Tool<Ctx> {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: Record<string, unknown>;
    // Writes are refused unless the role says it may write (the default is read-only).
    readonly readOnly: boolean;
    run(input: Record<string, unknown>, ctx: Ctx): Promise<string>;
}

export interface RoleModel {
    readonly model: string;
    readonly effort: ClaudeEffort;
}

export interface Role<Ctx, Result> extends RoleModel {
    readonly id: string;
    readonly system: string;
    readonly maxTurns: number;
    // Thinking and the reply share it.
    readonly maxTokens: number;
    readonly tools: readonly Tool<Ctx>[];
    readonly mayWrite?: boolean;
    // What its llm_call rows say; `role:<id>` when not given
    readonly purpose?: string;
    // The tool the role ends its run with; its input, once parsed, is the run's result.
    readonly finish: {
        readonly name: string;
        readonly description: string;
        readonly inputSchema: Record<string, unknown>;
        // Returns the result, or a message telling the model what to fix.
        parse(input: Record<string, unknown>): { ok: true; result: Result } | { ok: false; error: string };
    };
}

export interface RoleRun<Result> {
    readonly result: Result | null;
    readonly turns: number;
    readonly usage: DarioUsage;
    // The whole conversation, thinking included, for looking back at what the role did
    readonly transcript: readonly ChatMessage[];
    // Why there is no result, when there is none
    readonly error?: string;
}

export interface RunDeps {
    readonly baseUrl: string;
    readonly store: Store;
    readonly signal?: AbortSignal;
    readonly stallMs?: number;
    // Each tool the role calls, before it runs
    readonly onTool?: (name: string, input: Record<string, unknown>) => void;
    // Recorded with each call: the project it's for, and whether Timothy started it on his own (the daily budget counts those)
    readonly projectId?: number;
    readonly auto?: boolean;
}

const REPAIR_TURNS = 2;

const lastTurnNote = (finish: string) => `This is your last turn. Call ${finish} now with what you have; no other tool will run.`;

const CUT_OFF_NOTE =
    "Your last reply was cut off at the output limit, and whatever came after the cut was lost (a tool call still being written did not run). Work in smaller steps.";

const addUsage = (a: DarioUsage, b: DarioUsage): DarioUsage => ({
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
});

export async function runRole<Ctx, Result>(role: Role<Ctx, Result>, prompt: string, ctx: Ctx, deps: RunDeps): Promise<RoleRun<Result>> {
    const allowed = role.tools.filter((t) => t.readOnly || role.mayWrite);
    const specs: ToolSpec[] = [
        ...allowed.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
        { name: role.finish.name, description: role.finish.description, input_schema: role.finish.inputSchema },
    ];
    const byName = new Map(allowed.map((t) => [t.name, t]));
    const messages: ChatMessage[] = [{ role: "user", content: [{ type: "text", text: prompt }] }];
    let usage: DarioUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const purpose = role.purpose ?? `role:${role.id}`;
    const done = (turns: number, extra: { result: Result | null; error?: string }): RoleRun<Result> => ({ ...extra, turns, usage, transcript: messages });

    // A run that did its work and only handed it in wrong at the end gets a turn or two to fix it
    let limit = role.maxTurns;
    for (let turn = 1; turn <= limit; turn++) {
        const last = turn >= role.maxTurns;
        const started = performance.now();
        let reply;
        try {
            reply = await callClaude({
                baseUrl: deps.baseUrl,
                model: role.model,
                effort: role.effort,
                thinking: true,
                system: role.system,
                messages,
                tools: specs,
                maxTokens: role.maxTokens,
                signal: deps.signal,
                stallMs: deps.stallMs,
            });
        } catch (e) {
            deps.store.recordLlmCall({ purpose, model: role.model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: Math.round(performance.now() - started), ok: false, projectId: deps.projectId, auto: deps.auto });
            return done(turn, { result: null, error: (e as Error).message });
        }
        usage = addUsage(usage, reply.usage);
        deps.store.recordLlmCall({ purpose, model: reply.model, ...reply.usage, durationMs: Math.round(performance.now() - started), ok: true, projectId: deps.projectId, auto: deps.auto });

        // An empty reply (everything in it was cut off) adds nothing worth sending back.
        if (reply.content.length > 0) messages.push({ role: "assistant", content: reply.content });
        const cutOff = reply.stopReason === "max_tokens";
        const calls = reply.content.filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use");

        if (calls.length === 0) {
            if (last) return done(turn, { result: null, error: cutOff ? "The last reply was cut off at the output limit." : `The ${role.id} ended without calling ${role.finish.name}.` });
            messages.push({ role: "user", content: [{ type: "text", text: cutOff ? CUT_OFF_NOTE : `Finish by calling ${role.finish.name}.` }] });
            continue;
        }

        const results: ContentBlock[] = [];
        for (const call of calls) {
            const input = (call.input ?? {}) as Record<string, unknown>;
            if (call.name === role.finish.name) {
                const parsed = role.finish.parse(input);
                if (parsed.ok) return done(turn, { result: parsed.result });
                results.push({ type: "tool_result", tool_use_id: call.id, content: parsed.error, is_error: true });
                if (last && limit < role.maxTurns + REPAIR_TURNS) limit = turn + 1;
                continue;
            }
            const tool = byName.get(call.name);
            if (!tool || last) {
                const why = last ? lastTurnNote(role.finish.name) : `There is no tool named ${call.name} here.`;
                results.push({ type: "tool_result", tool_use_id: call.id, content: why, is_error: true });
                continue;
            }
            deps.onTool?.(call.name, input);
            try {
                results.push({ type: "tool_result", tool_use_id: call.id, content: await tool.run(input, ctx) });
            } catch (e) {
                results.push({ type: "tool_result", tool_use_id: call.id, content: (e as Error).message, is_error: true });
            }
        }
        if (cutOff) results.push({ type: "text", text: CUT_OFF_NOTE });
        if (turn + 1 === role.maxTurns) results.push({ type: "text", text: lastTurnNote(role.finish.name) });
        else if (last && turn < limit) results.push({ type: "text", text: `Fix what's wrong and call ${role.finish.name} again; no other tool will run.` });
        messages.push({ role: "user", content: results });
    }
    return done(limit, { result: null, error: `The ${role.id} used all ${role.maxTurns} turns without finishing.` });
}
