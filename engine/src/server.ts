import { stat } from "node:fs/promises";
import { isAbsolute, normalize } from "node:path";
import { AsideError, type Aside } from "./aside.ts";
import { callClaude, darioHealth, DarioError, textOf } from "./dario.ts";
import { BuildError, type BuildService } from "./builds.ts";
import { DreamError, startDream } from "./dreams.ts";
import { reviserPrompt, reviserRole } from "./roles/reviser.ts";
import { runRole } from "./roles/runner.ts";
import { FreezeError, type Decision, type FreezeService } from "./freeze.ts";
import { SettingsError, type SettingsService } from "./settings.ts";
import type { NewProject, Store } from "./store.ts";
import { NEEDS, WorkError, type Need, type WorkService } from "./work.ts";

export const ENGINE_VERSION = "0.4.0";

// The webview's origin in the Tauri app (macOS/Linux, Windows) and Vite's dev server.
const ALLOWED_ORIGINS = new Set(["tauri://localhost", "http://tauri.localhost", "http://localhost:1420", "http://127.0.0.1:1420"]);

const TALK_SYSTEM =
    "You are Timothy, a stakeholder in the user's software projects. You propose; the user decides. Answer in at most two short sentences.";

export interface EngineDeps {
    readonly config: SettingsService;
    readonly store: Store;
    readonly freeze: FreezeService;
    readonly builds: BuildService;
    readonly work: WorkService;
    readonly aside: Aside;
    readonly token: string;
}

const corsHeaders = (req: Request): Record<string, string> => {
    const origin = req.headers.get("origin");
    if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
    return {
        "access-control-allow-origin": origin,
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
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

class BadRequest extends Error {}

const readBody = async (req: Request): Promise<Record<string, unknown>> => {
    const body = await req.json().catch(() => null);
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("body_must_be_an_object");
    return body as Record<string, unknown>;
};

const stringList = (v: unknown, field: string, max: number): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > max || !v.every((s) => typeof s === "string")) throw new BadRequest(`${field}_invalid`);
    return [...new Set((v as string[]).map((s) => s.trim()).filter(Boolean))];
};

const folderList = async (v: unknown, field: string): Promise<string[]> => {
    const paths = stringList(v, field, 20).map((p) => normalize(p).replace(/\/+$/, ""));
    for (const p of paths) {
        if (!isAbsolute(p)) throw new BadRequest(`${field}_not_absolute`);
        const s = await stat(p).catch(() => null);
        if (!s?.isDirectory()) throw new BadRequest(`${field}_not_a_folder`);
    }
    return paths;
};

const parseProject = async (body: Record<string, unknown>): Promise<NewProject> => {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 80) throw new BadRequest("name_invalid");
    const people = stringList(body.people, "people", 30);
    if (people.some((p) => p.length > 60)) throw new BadRequest("people_invalid");
    return { name, codeFolders: await folderList(body.codeFolders, "code_folders"), docFolders: await folderList(body.docFolders, "doc_folders"), people };
};

const settingChange = (body: Record<string, unknown>): { path: string; value: unknown } => {
    if (typeof body.path !== "string" || !("value" in body)) throw new BadRequest("path_and_value_required");
    return { path: body.path, value: body.value };
};

async function talk(req: Request, deps: EngineDeps): Promise<Response> {
    const body = await readBody(req);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) return json(req, 400, { error: "message_required" });
    if (message.length > 4000) return json(req, 400, { error: "message_too_long" });

    const settings = deps.config.effective();
    const { model, effort } = settings.models.talk;
    const started = performance.now();
    try {
        const reply = await callClaude({
            baseUrl: settings.dario.baseUrl,
            model,
            effort,
            thinking: true,
            system: TALK_SYSTEM,
            messages: [{ role: "user", content: [{ type: "text", text: message }] }],
            maxTokens: 16_000,
            signal: req.signal,
        });
        deps.store.recordLlmCall({ purpose: "talk", model: reply.model, ...reply.usage, durationMs: Math.round(performance.now() - started), ok: true });
        return json(req, 200, { text: textOf(reply.content), model: reply.model, usage: reply.usage });
    } catch (e) {
        deps.store.recordLlmCall({ purpose: "talk", model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: Math.round(performance.now() - started), ok: false });
        return json(req, e instanceof DarioError ? 502 : 500, { error: "llm_failed", detail: (e as Error).message });
    }
}

// The owner's feedback goes to a reviser, which rewrites the proposal itself
async function rework(req: Request, id: number, deps: EngineDeps): Promise<Response> {
    const proposal = deps.store.getProposal(id);
    if (!proposal) return json(req, 404, { error: "proposal_not_found" });
    const body = await readBody(req);
    const feedback = typeof body.feedback === "string" ? body.feedback.trim() : "";
    if (!feedback) return json(req, 400, { error: "feedback_required" });
    if (feedback.length > 4000) return json(req, 400, { error: "feedback_too_long" });

    const project = deps.store.getProject(proposal.projectId)!;
    const settings = deps.config.effective(project.id);
    const out = await runRole(reviserRole(settings.models.dreamer), reviserPrompt(project, proposal, feedback), project, {
        baseUrl: settings.dario.baseUrl,
        store: deps.store,
        signal: req.signal,
    });
    if (!out.result) return json(req, 502, { error: "rework_failed", detail: out.error ?? "No reworked proposal came back." });
    return json(req, 200, { proposal: deps.store.reviseProposal(id, out.result) });
}

async function route(req: Request, deps: EngineDeps): Promise<Response> {
    const { pathname } = new URL(req.url);
    const m = req.method;

    if (m === "GET" && pathname === "/health") {
        return json(req, 200, { ok: true, version: ENGINE_VERSION, dario: await darioHealth(deps.config.effective().dario.baseUrl), llmCalls: deps.store.llmCallCount() });
    }
    if (m === "POST" && pathname === "/talk") return talk(req, deps);

    if (pathname === "/settings") {
        if (m === "GET") return json(req, 200, { settings: deps.config.describe() });
        if (m === "PUT") {
            const { path, value } = settingChange(await readBody(req));
            deps.config.setCentral(path, value);
            return json(req, 200, { settings: deps.config.describe() });
        }
    }

    if (pathname === "/freeze" && m === "GET") return json(req, 200, deps.freeze.overview());
    if (m === "POST" && pathname === "/freeze/open") {
        deps.freeze.open();
        return json(req, 200, deps.freeze.overview());
    }
    if (m === "POST" && pathname === "/freeze/close") {
        deps.freeze.close("you");
        return json(req, 200, deps.freeze.overview());
    }
    if (m === "POST" && pathname === "/freeze/postpone") {
        deps.freeze.postpone();
        return json(req, 200, deps.freeze.overview());
    }
    const proposal = pathname.match(/^\/proposals\/(\d+)\/decision$/);
    if (m === "POST" && proposal) {
        const body = await readBody(req);
        return json(req, 200, { proposal: deps.freeze.decide(Number(proposal[1]), body.decision as Decision) });
    }
    const toRework = pathname.match(/^\/proposals\/(\d+)\/rework$/);
    if (m === "POST" && toRework) return rework(req, Number(toRework[1]), deps);

    if (pathname === "/now" && m === "GET") return json(req, 200, await deps.work.now());
    if (m === "POST" && pathname === "/now/start") {
        const { kind, projectId } = await readBody(req);
        if (kind !== "work" && kind !== "dream") throw new BadRequest("kind_invalid");
        if (projectId !== undefined && typeof projectId !== "number") throw new BadRequest("project_id_invalid");
        await deps.work.start(kind, projectId);
        return json(req, 200, await deps.work.now());
    }
    if (m === "POST" && pathname === "/now/seen") {
        deps.work.seen();
        return json(req, 200, await deps.work.now());
    }
    if (m === "POST" && pathname === "/now/stop") {
        deps.work.stop();
        return json(req, 200, await deps.work.now());
    }
    if (m === "POST" && pathname === "/now/pause") {
        const { need } = await readBody(req);
        if (!NEEDS.includes(need as Need)) throw new BadRequest("need_invalid");
        deps.work.pauseWork(need as Need);
        return json(req, 200, await deps.work.now());
    }
    if (m === "GET" && pathname === "/presence") return json(req, 200, deps.work.presence());
    const stash = pathname.match(/^\/stashes\/(\d+)\/(back|keep)$/);
    if (m === "POST" && stash) {
        if (stash[2] === "back") await deps.aside.putBack(Number(stash[1]));
        else deps.aside.keep(Number(stash[1]));
        return json(req, 200, await deps.work.now());
    }
    if (m === "POST" && pathname === "/pause") {
        const { until } = await readBody(req);
        if (until !== null && typeof until !== "string") throw new BadRequest("until_invalid");
        const at = until === null ? null : new Date(until);
        if (at && Number.isNaN(at.getTime())) throw new BadRequest("until_invalid");
        if (at && at.getTime() <= Date.now()) throw new BadRequest("until_in_the_past");
        deps.work.pause(at);
        return json(req, 200, await deps.work.now());
    }
    if (m === "POST" && pathname === "/resume") {
        deps.work.resume();
        return json(req, 200, await deps.work.now());
    }
    const retry = pathname.match(/^\/builds\/(\d+)\/retry$/);
    if (m === "POST" && retry) {
        deps.work.retry(Number(retry[1]));
        return json(req, 200, await deps.work.now());
    }

    if (pathname === "/projects") {
        if (m === "GET") return json(req, 200, { projects: deps.store.listProjects() });
        if (m === "POST") return json(req, 201, { project: deps.store.createProject(await parseProject(await readBody(req))) });
    }

    const pm = pathname.match(/^\/projects\/(\d+)(?:\/(dreams|settings|changes|on))?$/);
    if (!pm) return json(req, 404, { error: "not_found" });
    const id = Number(pm[1]);
    const project = deps.store.getProject(id);
    if (!project) return json(req, 404, { error: "project_not_found" });

    switch (`${m} ${pm[2] ?? ""}`) {
        case "GET ":
            return json(req, 200, { project, proposals: deps.store.proposals(id), dreams: deps.store.dreamRuns(id), builds: deps.store.builds(id) });
        case "PATCH ":
            return json(req, 200, { project: deps.store.updateProject(id, await parseProject({ ...project, ...(await readBody(req)) })) });
        case "DELETE ":
            deps.store.deleteProject(id);
            return json(req, 200, { deleted: true });
        case "POST dreams":
            try {
                return json(req, 202, { dream: startDream(id, deps) });
            } catch (e) {
                if (e instanceof DreamError) return json(req, e.code === "already_dreaming" || e.code === "off" ? 409 : 400, { error: e.code, detail: e.message });
                throw e;
            }
        case "POST changes": {
            const { answer, fingerprint } = await readBody(req);
            if (answer !== "leave" && answer !== "aside") throw new BadRequest("answer_invalid");
            if (typeof fingerprint !== "string" || !fingerprint) throw new BadRequest("fingerprint_required");
            deps.aside.answer(id, fingerprint, answer);
            await deps.work.recheck();
            return json(req, 200, await deps.work.now());
        }
        case "PUT on": {
            const { on } = await readBody(req);
            if (typeof on !== "boolean") throw new BadRequest("on_invalid");
            await deps.work.switchProject(id, on);
            return json(req, 200, { project: deps.store.getProject(id), now: await deps.work.now() });
        }
        case "GET settings":
            return json(req, 200, { settings: deps.config.describe(id) });
        case "PUT settings": {
            const { path, value } = settingChange(await readBody(req));
            deps.config.setForProject(id, path, value);
            return json(req, 200, { settings: deps.config.describe(id) });
        }
    }
    return json(req, 404, { error: "not_found" });
}

export const handle = async (req: Request, deps: EngineDeps): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    const auth = req.headers.get("authorization") ?? "";
    if (!constantTimeEqual(auth, `Bearer ${deps.token}`)) return json(req, 401, { error: "unauthorized" });
    try {
        return await route(req, deps);
    } catch (e) {
        if (e instanceof BadRequest) return json(req, 400, { error: e.message });
        if (e instanceof SettingsError) return json(req, 400, { error: "setting_invalid", detail: e.message });
        if (e instanceof FreezeError) return json(req, e.code === "not_found" ? 404 : 409, { error: e.code, detail: e.message });
        if (e instanceof BuildError) return json(req, e.code === "not_found" ? 404 : 409, { error: e.code, detail: e.message });
        if (e instanceof WorkError) return json(req, 409, { error: e.code, detail: e.message });
        if (e instanceof AsideError) return json(req, e.code === "not_found" ? 404 : 409, { error: e.code, detail: e.message });
        throw e;
    }
};
