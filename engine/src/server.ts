import { stat } from "node:fs/promises";
import { isAbsolute, join, normalize } from "node:path";
import { AsideError, type Aside } from "./aside.ts";
import { shotsDir } from "./browse.ts";
import { DeckError, type Decks } from "./deck.ts";
import type { YeRunner } from "./ye.ts";
import { darioHealth } from "./dario.ts";
import { BuildError, type BuildService } from "./builds.ts";
import { DreamError, startDream } from "./dreams.ts";
import { rework as reworkProposal } from "./roles/reviser.ts";
import { FreezeError, type Decision, type FreezeService } from "./freeze.ts";
import { SECTIONS } from "./config/registry.ts";
import { SettingsError, type SettingsService } from "./settings.ts";
import type { NewProject, Store } from "./store.ts";
import type { Summaries } from "./summaries.ts";
import { introLater } from "./intro.ts";
import type { Logos } from "./logos.ts";
import { answerSchedule, conversation, startIntro, talk as talkTo, TalkError, undoAction, type Looking } from "./talk.ts";
import { usageReport } from "./usage.ts";
import { ReviewError, type ReviewService } from "./reviews.ts";
import { listWeeks, presentation, week as weekView } from "./weeks.ts";
import { NEEDS, WorkError, type Need, type WorkService } from "./work.ts";

export const ENGINE_VERSION = "0.13.0";

// The webview's origin in the Tauri app (macOS/Linux, Windows) and Vite's dev server; one
// more (HEYTIMOTHY_ORIGIN) for a second dev server on another port, next to the running app.
const ALLOWED_ORIGINS = new Set(["tauri://localhost", "http://tauri.localhost", "http://localhost:1420", "http://127.0.0.1:1420", ...(process.env.HEYTIMOTHY_ORIGIN ? [process.env.HEYTIMOTHY_ORIGIN] : [])]);

export interface EngineDeps {
    readonly config: SettingsService;
    readonly store: Store;
    readonly freeze: FreezeService;
    readonly builds: BuildService;
    readonly work: WorkService;
    readonly aside: Aside;
    readonly summaries: Summaries;
    readonly reviews: ReviewService;
    readonly logos: Logos;
    readonly token: string;
    // Timothy's home (screenshots live there), Ye for the dreamer's tries, and the weekly presentations
    readonly home?: string;
    readonly runYe?: YeRunner;
    readonly decks?: Decks;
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

/** Which page you're on, as the app sends it with a message */
const parseLooking = (v: unknown): Looking | null => {
    if (v === undefined || v === null) return null;
    const l = v as Record<string, unknown>;
    if (typeof v !== "object" || typeof l.path !== "string" || l.path.length > 300) throw new BadRequest("page_invalid");
    const id = (x: unknown) => (typeof x === "number" && Number.isInteger(x) ? x : undefined);
    return { path: l.path, projectId: id(l.projectId), ideaId: id(l.ideaId) };
};

async function talk(req: Request, deps: EngineDeps): Promise<Response> {
    const body = await readBody(req);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) return json(req, 400, { error: "message_required" });
    if (message.length > 4000) return json(req, 400, { error: "message_too_long" });
    return json(req, 200, { conversation: await talkTo(deps, message, parseLooking(body.page), req.signal) });
}

async function rework(req: Request, id: number, deps: EngineDeps): Promise<Response> {
    const proposal = deps.store.getProposal(id);
    if (!proposal) return json(req, 404, { error: "proposal_not_found" });
    const body = await readBody(req);
    const feedback = typeof body.feedback === "string" ? body.feedback.trim() : "";
    if (!feedback) return json(req, 400, { error: "feedback_required" });
    if (feedback.length > 4000) return json(req, 400, { error: "feedback_too_long" });
    const out = await reworkProposal(proposal, feedback, { store: deps.store, config: deps.config, signal: req.signal });
    if ("error" in out) return json(req, 502, { error: "rework_failed", detail: out.error });
    return json(req, 200, { proposal: out.proposal });
}

async function route(req: Request, deps: EngineDeps): Promise<Response> {
    const { pathname } = new URL(req.url);
    const m = req.method;

    if (m === "GET" && pathname === "/health") {
        return json(req, 200, { ok: true, version: ENGINE_VERSION, dario: await darioHealth(deps.config.effective().dario.baseUrl), llmCalls: deps.store.llmCallCount() });
    }
    if (pathname === "/talk") {
        if (m === "GET") return json(req, 200, { conversation: conversation(deps.store) });
        if (m === "POST") return talk(req, deps);
    }
    if (m === "POST" && pathname === "/talk/new") {
        // An empty one is new enough
        if (deps.store.talkMessages(deps.store.currentConversation(), 1).length > 0) deps.store.newConversation();
        return json(req, 200, { conversation: conversation(deps.store) });
    }
    const undo = pathname.match(/^\/talk\/actions\/(\d+)\/undo$/);
    if (m === "POST" && undo) return json(req, 200, { conversation: await undoAction(deps, Number(undo[1])) });
    if (m === "POST" && pathname === "/talk/intro") {
        const body = await readBody(req);
        return json(req, 200, { conversation: await startIntro(deps, parseLooking(body.page), req.signal) });
    }
    const week = pathname.match(/^\/talk\/schedules\/(\d+)$/);
    if (m === "POST" && week) {
        const { answer } = await readBody(req);
        if (answer !== "yes" && answer !== "not_yet") throw new BadRequest("answer_invalid");
        return json(req, 200, { conversation: await answerSchedule(deps, Number(week[1]), answer) });
    }
    if (m === "POST" && pathname === "/intro/later") {
        introLater(deps.store);
        return json(req, 200, await deps.work.now());
    }

    if (pathname === "/settings") {
        if (m === "GET") return json(req, 200, { settings: deps.config.describe(), sections: SECTIONS });
        if (m === "PUT") {
            const { path, value } = settingChange(await readBody(req));
            deps.config.setCentral(path, value);
            return json(req, 200, { settings: deps.config.describe(), sections: SECTIONS });
        }
    }

    // Your plan's windows per seat as dario reads them, the limits now, and today's tokens per project
    if (m === "GET" && pathname === "/usage") return json(req, 200, { usage: await usageReport(deps.store, deps.config, deps.work.usage) });

    // Reviews: what waits for your answer and what you answered lately; approve, decline, change
    if (m === "GET" && pathname === "/reviews") return json(req, 200, deps.reviews.list());
    const review = pathname.match(/^\/reviews\/(\d+)\/(approve|decline|change)$/);
    if (m === "POST" && review) {
        const id = Number(review[1]);
        const body = await readBody(req);
        if (review[2] === "approve") await deps.reviews.approve(id, "you");
        else if (review[2] === "decline") {
            if (body.deleteBranch !== undefined && typeof body.deleteBranch !== "boolean") throw new BadRequest("delete_branch_invalid");
            await deps.reviews.decline(id, body.deleteBranch === true);
        } else {
            if (typeof body.comment !== "string") throw new BadRequest("comment_required");
            await deps.reviews.change(id, body.comment);
        }
        return json(req, 200, deps.reviews.list());
    }

    // The presentation page: past weeks with what was merged, and the coming freeze's agenda
    if (m === "GET" && pathname === "/presentation") return json(req, 200, presentation(deps));
    // Every week, newest first (the sidebar's Past weeks), and one week in full ("current": the running one; Talk's get_week)
    if (m === "GET" && pathname === "/weeks") return json(req, 200, { weeks: listWeeks(deps.store) });
    const oneWeek = pathname.match(/^\/weeks\/(\d+|current)$/);
    if (m === "GET" && oneWeek) {
        const found = await weekView(deps, oneWeek[1] === "current" ? "current" : Number(oneWeek[1]));
        return found ? json(req, 200, { week: found }) : json(req, 404, { error: "week_not_found" });
    }
    // A week's presentation: the HTML file, make it (again), or show the file in the Finder
    const deck = pathname.match(/^\/weeks\/(\d+|current)\/deck(\/reveal)?$/);
    if (deck && deps.decks) {
        const id = deck[1] === "current" ? "current" : Number(deck[1]);
        if (m === "POST" && !deck[2]) return json(req, 202, { deck: deps.decks.make(id) });
        if (id === "current") throw new BadRequest("week_id_required");
        if (m === "GET" && !deck[2]) {
            const html = deps.decks.html(id);
            if (!html) return json(req, 404, { error: "no_deck" });
            return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...corsHeaders(req) } });
        }
        if (m === "POST" && deck[2]) {
            if (!deps.decks.html(id)) return json(req, 404, { error: "no_deck" });
            Bun.spawn(["open", "-R", deps.decks.file(id)], { stdout: "ignore", stderr: "ignore" });
            return json(req, 200, { ok: true });
        }
    }

    // A change's screenshots, as its review shows them
    const shot = pathname.match(/^\/shots\/(build-\d+)\/(build-\d+-\d+\.(?:png|jpe?g))$/i);
    if (m === "GET" && shot && deps.home && shot[2]!.startsWith(`${shot[1]}-`)) {
        const file = Bun.file(join(shotsDir(deps.home, shot[1]!), shot[2]!));
        if (!(await file.exists())) return json(req, 404, { error: "no_shot" });
        return new Response(file, { headers: { "content-type": file.type, "cache-control": "private, max-age=31536000, immutable", ...corsHeaders(req) } });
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
        // Each with its logo's version (null: none found), for the app to ask for the file
        if (m === "GET") {
            const projects = deps.store.listProjects();
            const logos = await Promise.all(projects.map((p) => deps.logos.of(p).catch(() => null)));
            return json(req, 200, { projects: projects.map((p, i) => ({ ...p, logo: logos[i]?.version ?? null })) });
        }
        if (m === "POST") return json(req, 201, { project: deps.store.createProject(await parseProject(await readBody(req))) });
    }

    const pm = pathname.match(/^\/projects\/(\d+)(?:\/(dreams|settings|changes|on|notes|logo))?$/);
    if (!pm) return json(req, 404, { error: "not_found" });
    const id = Number(pm[1]);
    const project = deps.store.getProject(id);
    if (!project) return json(req, 404, { error: "project_not_found" });

    switch (`${m} ${pm[2] ?? ""}`) {
        case "GET ":
            // Looking at a project is when its summary is checked (at most every few minutes; a
            // few small reads, and a summary due is queued, not waited for)
            await deps.summaries.check(id);
            return json(req, 200, {
                project,
                proposals: deps.store.proposals(id),
                dreams: deps.store.dreamRuns(id),
                builds: deps.store.builds(id),
                reviews: deps.store.reviewsOfProject(id),
                summary: deps.summaries.view(id),
            });
        case "PUT notes": {
            // Your correction: kept apart from the summary, which is written again with it
            const { notes } = await readBody(req);
            if (typeof notes !== "string" || notes.length > 4000) throw new BadRequest("notes_invalid");
            deps.store.setOwnerNotes(id, notes.trim());
            await deps.summaries.check(id, { force: true });
            return json(req, 200, { summary: deps.summaries.view(id) });
        }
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
        case "GET logo": {
            const logo = await deps.logos.of(project).catch(() => null);
            const file = logo && Bun.file(logo.path);
            if (!logo || !file || !(await file.exists())) return json(req, 404, { error: "no_logo" });
            // The app asks with the version in the address, so a changed logo is a new address
            return new Response(file, { headers: { "content-type": logo.type, "cache-control": "private, max-age=31536000, immutable", ...corsHeaders(req) } });
        }
        case "GET settings":
            return json(req, 200, { settings: deps.config.describe(id), sections: SECTIONS });
        case "PUT settings": {
            const { path, value } = settingChange(await readBody(req));
            deps.config.setForProject(id, path, value);
            return json(req, 200, { settings: deps.config.describe(id), sections: SECTIONS });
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
        if (e instanceof TalkError) return json(req, e.code === "not_found" ? 404 : 409, { error: e.code, detail: e.message });
        if (e instanceof ReviewError) return json(req, e.code === "not_found" ? 404 : e.code === "invalid" ? 400 : 409, { error: e.code, detail: e.message });
        if (e instanceof DeckError) return json(req, e.code === "not_found" ? 404 : 409, { error: e.code, detail: e.message });
        throw e;
    }
};
