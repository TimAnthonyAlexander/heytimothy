import { callDario, type ChatMessage, type ContentBlock, type DarioUsage, type ToolSpec } from "../dario.ts";
import type { Store } from "../store.ts";

// A role is one focused job: its prompt, its model, its turn budget, and the only tools
// it may call. Each run is a fresh, short-lived instance: nothing carries over between
// runs except what the harness stores.

export interface Tool<Ctx> {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: Record<string, unknown>;
    // Writes are refused unless the role says it may write (the default is read-only).
    readonly readOnly: boolean;
    run(input: Record<string, unknown>, ctx: Ctx): Promise<string>;
}

export interface Role<Ctx, Result> {
    readonly id: string;
    readonly system: string;
    readonly model: string;
    readonly maxTurns: number;
    readonly maxTokens: number;
    readonly tools: readonly Tool<Ctx>[];
    readonly mayWrite?: boolean;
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
    // Why there is no result, when there is none
    readonly error?: string;
}

export interface RunDeps {
    readonly baseUrl: string;
    readonly store: Store;
    readonly signal?: AbortSignal;
}

const lastTurnNote = (finish: string) =>
    `This is your last turn. Call ${finish} now with what you have; no other tool will run.`;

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

    for (let turn = 1; turn <= role.maxTurns; turn++) {
        const last = turn === role.maxTurns;
        const started = performance.now();
        let response;
        try {
            response = await callDario({
                baseUrl: deps.baseUrl,
                model: role.model,
                system: role.system,
                messages,
                tools: specs,
                maxTokens: role.maxTokens,
                signal: deps.signal,
            });
        } catch (e) {
            deps.store.recordLlmCall({ purpose: `role:${role.id}`, model: role.model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: Math.round(performance.now() - started), ok: false });
            return { result: null, turns: turn, usage, error: (e as Error).message };
        }
        usage = addUsage(usage, response.usage);
        deps.store.recordLlmCall({ purpose: `role:${role.id}`, model: response.model, ...response.usage, durationMs: Math.round(performance.now() - started), ok: true });

        messages.push({ role: "assistant", content: response.content });
        const calls = response.content.filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use");
        if (calls.length === 0) {
            if (last) return { result: null, turns: turn, usage, error: `The ${role.id} ended without calling ${role.finish.name}.` };
            messages.push({ role: "user", content: [{ type: "text", text: `Finish by calling ${role.finish.name}.` }] });
            continue;
        }

        const results: ContentBlock[] = [];
        for (const call of calls) {
            const input = (call.input ?? {}) as Record<string, unknown>;
            if (call.name === role.finish.name) {
                const parsed = role.finish.parse(input);
                if (parsed.ok) return { result: parsed.result, turns: turn, usage };
                results.push({ type: "tool_result", tool_use_id: call.id, content: parsed.error, is_error: true });
                continue;
            }
            const tool = byName.get(call.name);
            if (!tool || last) {
                const why = last ? lastTurnNote(role.finish.name) : `There is no tool named ${call.name} here.`;
                results.push({ type: "tool_result", tool_use_id: call.id, content: why, is_error: true });
                continue;
            }
            try {
                results.push({ type: "tool_result", tool_use_id: call.id, content: await tool.run(input, ctx) });
            } catch (e) {
                results.push({ type: "tool_result", tool_use_id: call.id, content: (e as Error).message, is_error: true });
            }
        }
        if (turn + 1 === role.maxTurns) results.push({ type: "text", text: lastTurnNote(role.finish.name) });
        messages.push({ role: "user", content: results });
    }
    return { result: null, turns: role.maxTurns, usage, error: `The ${role.id} used all ${role.maxTurns} turns without finishing.` };
}
