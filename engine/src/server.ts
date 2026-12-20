import { askDario, darioHealth, DarioError } from "./dario.ts";
import type { Settings } from "./settings.ts";
import type { Store } from "./store.ts";

export const ENGINE_VERSION = "0.1.0";

// The webview's origin in the Tauri app (macOS/Linux, Windows) and Vite's dev server.
const ALLOWED_ORIGINS = new Set(["tauri://localhost", "http://tauri.localhost", "http://localhost:1420", "http://127.0.0.1:1420"]);

const TALK_SYSTEM =
    "You are Timothy, a stakeholder in the user's software projects. You propose; the user decides. Answer in at most two short sentences.";

export interface EngineDeps {
    readonly settings: Settings;
    readonly store: Store;
    readonly token: string;
}

const corsHeaders = (req: Request): Record<string, string> => {
    const origin = req.headers.get("origin");
    if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
    return {
        "access-control-allow-origin": origin,
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        vary: "origin",
    };
};

const json = (req: Request, status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...corsHeaders(req) } });

const constantTimeEqual = (a: string, b: string): boolean => {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
};

export const handle = async (req: Request, deps: EngineDeps): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });

    const auth = req.headers.get("authorization") ?? "";
    if (!constantTimeEqual(auth, `Bearer ${deps.token}`)) return json(req, 401, { error: "unauthorized" });

    const { pathname } = new URL(req.url);

    if (req.method === "GET" && pathname === "/health") {
        return json(req, 200, {
            ok: true,
            version: ENGINE_VERSION,
            dario: await darioHealth(deps.settings.dario.baseUrl),
            llmCalls: deps.store.llmCallCount(),
        });
    }

    if (req.method === "POST" && pathname === "/talk") {
        const body = (await req.json().catch(() => null)) as { message?: unknown } | null;
        const message = typeof body?.message === "string" ? body.message.trim() : "";
        if (!message) return json(req, 400, { error: "message_required" });
        if (message.length > 4000) return json(req, 400, { error: "message_too_long" });

        const model = deps.settings.models.thin;
        const started = performance.now();
        try {
            const reply = await askDario({
                baseUrl: deps.settings.dario.baseUrl,
                model,
                system: TALK_SYSTEM,
                prompt: message,
                maxTokens: 400,
                signal: req.signal,
            });
            deps.store.recordLlmCall({ purpose: "talk", model: reply.model, ...reply.usage, durationMs: Math.round(performance.now() - started), ok: true });
            return json(req, 200, { text: reply.text, model: reply.model, usage: reply.usage });
        } catch (e) {
            deps.store.recordLlmCall({
                purpose: "talk",
                model,
                inputTokens: 0,
                outputTokens: 0,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                durationMs: Math.round(performance.now() - started),
                ok: false,
            });
            const status = e instanceof DarioError ? 502 : 500;
            return json(req, status, { error: "llm_failed", detail: (e as Error).message });
        }
    }

    return json(req, 404, { error: "not_found" });
};
