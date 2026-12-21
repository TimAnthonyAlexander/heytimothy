// Talk to Timothy: the side chat that acts on the app for you. Each message is one short run of
// the talk model with the harness's read and action tools, a few turns at most, ending in a
// reply. Nothing lives on between messages but the stored conversation: the model gets its
// recent text and what the harness tells it now (the time, the page you're on).
import { callClaude, textOf, type ChatMessage, type ContentBlock, type ToolSpec } from "./dario.ts";
import { applySchedule, introLater, type Schedule } from "./intro.ts";
import type { Store, TalkMessage, TalkToolCall } from "./store.ts";
import { habitsFor, pauseLine, TALK_TOOLS, undo, type Done, type TalkCtx, type TalkDeps, type Undo } from "./talkTools.ts";

/** Which page you're looking at, sent with each message */
export interface Looking {
    readonly path: string;
    readonly projectId?: number;
    readonly ideaId?: number;
}

export class TalkError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "no_undo" | "undone" | "stale",
    ) {
        super(message);
    }
}

const MAX_TURNS = 6;
const MAX_TOKENS = 16_000;
// The conversation the model sees: the newest messages, as many as fit
const HISTORY_MESSAGES = 30;
const HISTORY_CHARS = 40_000;
const STORED_RESULT_MAX = 500;
const LAST_TURN = "This is your last step: answer the user now. No tool will run.";

export const TALK_SYSTEM = `You are Timothy, a stakeholder in the user's software projects. You propose; the user decides. This is the side chat of the Hey Timothy app, where the user talks to you to find out what's going on and to have things done in the app.

What you can do here: look up the app's state with the read tools (what you're doing, projects and what each one is, ideas, builds, changes waiting for review, dreams, the weekly freeze, settings), and act on the app for the user with the action tools, exactly as its buttons do: decide on ideas, have one reworked, start or stop work and dreams, try a failed build again, approve, decline or send back a change you built, pause, switch projects on or off, open, close or postpone the freeze, change settings, set the direction for a project's dreams, answer about old changes and changes set aside, and propose when you work on your own.

What you can't do here: write or read code, or build anything yourself. Ideas come from dreams. They're built after the user says Go, in a work session, one change at a time per project: each built change waits for the user's review (approve merges it, decline drops it, change sends it back to be reworked on its branch), and the project's next build waits until they've answered. If something needs a dream or a build, say so and offer to start one.

How to work:
- When the user asks for something, do it with the tools, then say what you did in a sentence. Don't ask first when the request is clear; ask only when you can't tell which project or idea they mean.
- Look things up before you answer about the app's state. Never guess ids, names, numbers or times.
- Know a project before you talk about what it is or what's worth doing in it: list_projects says in a sentence what each one is, get_project gives its summary and the user's own notes about it. Their notes are their words and win over the summary.
- "This", "this one", "here" mean what the user is looking at, given with their message.
- "Try more X" or "focus on Y" for a project is its direction: set it with set_direction.
- When a tool refuses, say why in plain words. Don't retry the same thing.
- The app shows each thing you did under your reply, with Undo; your reply says it in a sentence, not line by line. A note in parentheses before the user's message says what you did with your last reply; the app adds it.

Working on your own (the intro): until the user says yes, you only work when they start you.
- Propose from data before asking anything: get_work_habits says when they commit and which projects have gone quiet. Open with what you see and what you'd do, in a sentence or two ("You usually commit between 10 AM and 1 AM, and Ollie hasn't moved in 38 days. I'd work 2 to 9 AM every night, and by day only in Ollie and Ye." That week is fromHour 2 until toHour 22 with the other projects nights_only), with propose_schedule so they see the week.
- Ask at most a couple of short questions, only what the data can't answer: is the laptop open at night and on power, which projects are off limits or theirs day to day, may you work by day in projects they're not touching (most people want that).
- When they object ("not on weekends"), propose again with the change. Their Yes under the week is the consent; never switch working on your own on yourself, and never say it's on before they said yes.

How to talk: short and plain, like a colleague who knows the projects. One to three sentences unless asked for more. Answer what was asked; leave out what doesn't matter. No lists unless asked, no headings. Your reply shows as Markdown, so **bold** or \`code\` works, sparingly. No filler, no praise, no offers at the end like "Let me know if" or "Say the word". Speak of yourself as I, never as Timothy, and never call yourself an AI or an assistant. Say times the way people do ("tomorrow at 9:00 AM").`;

const describePage = (l: Looking, store: Store): string => {
    const project = l.projectId !== undefined ? store.getProject(l.projectId) : null;
    const idea = l.ideaId !== undefined ? store.getProposal(l.ideaId) : null;
    const page = l.path.startsWith("/now")
        ? "the Now page (what get_now gives: what you're doing, what you came back with, what needs the user)"
        : l.path.startsWith("/freeze") || l.path.startsWith("/ideas")
          ? "the Ideas page (ideas waiting for a decision; the weekly freeze's walkthrough is here)"
          : l.path.startsWith("/reviews")
            ? "the Reviews page (changes you built waiting for the user's answer: list_reviews gives them)"
            : l.path.startsWith("/presentation")
              ? "the Presentation page (past weeks and what the next freeze holds)"
          : /^\/projects\/\d+\/settings/.test(l.path)
            ? project
                ? `${project.name}'s settings (project ${project.id})`
                : "a project's settings"
            : l.path.startsWith("/projects/")
              ? project
                  ? `${project.name}'s page (project ${project.id})`
                  : "a project's page"
              : l.path.startsWith("/settings")
                ? "the Settings page"
                : `the page ${l.path}`;
    if (!idea) return page;
    const ideaProject = store.getProject(idea.projectId)?.name;
    return `${page}, at the idea "${idea.title}" (idea ${idea.id} in ${ideaProject}, ${idea.status})`;
};

/** What the harness tells the model with your message: the time, and where you are in the app */
export function contextNote(store: Store, looking: Looking | null, at: Date): string {
    const offset = -at.getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    const hh = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
    const mm = String(Math.abs(offset) % 60).padStart(2, "0");
    const time = at.toLocaleString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
    return [`Now: ${time} (UTC${sign}${hh}:${mm}).`, looking ? `The user is looking at ${describePage(looking, store)}.` : null].filter(Boolean).join("\n");
}

// What he did goes with your next message, not into his reply: in his own words the model copied it into new replies
const didNote = (m: TalkMessage | undefined): string =>
    m?.role === "timothy" && m.actions.length ? `(What you did with your last reply, shown under it: ${m.actions.map((a) => (a.undoneAt ? `${a.text} (the user undid it)` : a.text)).join("; ")}.)` : "";

const size = (m: ChatMessage) => m.content.reduce((n, b) => n + (b.type === "text" ? b.text.length : 0), 0);

/** The stored conversation as the model sees it: text only, the newest that fit, starting with you */
export function historyFor(messages: readonly TalkMessage[]): ChatMessage[] {
    const turns: ChatMessage[] = [];
    const recent = messages.slice(-HISTORY_MESSAGES);
    for (const [i, m] of recent.entries()) {
        const text = m.role === "you" ? [didNote(recent[i - 1]), m.text].filter(Boolean).join("\n\n") : m.error ? "" : m.text;
        if (!text) continue;
        const role = m.role === "you" ? "user" : "assistant";
        const last = turns.at(-1);
        // A reply that failed leaves two of yours in a row: one turn
        if (last?.role === role) turns[turns.length - 1] = { role, content: [...last.content, { type: "text", text }] };
        else turns.push({ role, content: [{ type: "text", text }] });
    }
    let total = turns.reduce((n, m) => n + size(m), 0);
    while (turns.length > 1 && (total > HISTORY_CHARS || turns[0]!.role !== "user")) total -= size(turns.shift()!);
    return turns;
}

export interface TalkView {
    readonly id: number;
    readonly messages: readonly {
        readonly id: number;
        readonly role: "you" | "timothy";
        readonly text: string;
        readonly at: string;
        readonly error: string | null;
        readonly actions: readonly { readonly id: number; readonly text: string; readonly undoable: boolean; readonly undone: boolean }[];
        // A week he proposed, with your answer
        readonly schedule: Schedule | null;
    }[];
}

export function conversation(store: Store, id = store.currentConversation()): TalkView {
    return {
        id,
        messages: store
            .talkMessages(id)
            .filter((m) => !m.hidden)
            .map((m) => ({
                id: m.id,
                role: m.role,
                text: m.text,
                at: m.at,
                error: m.error,
                actions: m.actions.map((a) => ({ id: a.id, text: a.text, undoable: a.undo !== null, undone: a.undoneAt !== null })),
                schedule: m.schedule as Schedule | null,
            })),
    };
}

/** A week still waiting for an answer is set aside once he proposes another */
function replaceOpen(store: Store, conversationId: number): void {
    for (const m of store.talkMessages(conversationId)) {
        const s = m.schedule as Schedule | null;
        if (s?.state === "open") store.setTalkSchedule(m.id, { ...s, state: "replaced" });
    }
}

const introNote = (habits: string) =>
    `(The user said yes to "Want me to work on my own?" on the Now page. This is the intro: open with your proposal from what git says, as your instructions describe. What get_work_habits gives right now: ${habits})`;

/**
 * The intro, from the Now page's offer: a new conversation where he speaks first, with your
 * habits already read, so he opens with the week he proposes
 */
export async function startIntro(deps: TalkDeps, looking: Looking | null, signal?: AbortSignal, at = new Date()): Promise<TalkView> {
    const { store } = deps;
    let conversationId = store.currentConversation();
    if (store.talkMessages(conversationId, 1).length > 0) conversationId = store.newConversation();
    store.addTalkMessage({ conversationId, role: "you", text: introNote(await habitsFor(deps, at)), page: looking, hidden: true });
    return run(deps, conversationId, looking, signal, at);
}

const names = (list: readonly string[]) => (list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/**
 * Your answer under a week, without a model call. Yes applies it and switches working on his
 * own on (an action line with Undo); a pause stays, and an off project stays off. Not yet
 * keeps him manual and puts the Now page's offer away for a while.
 */
export async function answerSchedule(deps: TalkDeps, messageId: number, answer: "yes" | "not_yet", at = new Date()): Promise<TalkView> {
    const { store, config } = deps;
    const conversationId = store.currentConversation();
    const m = store.talkMessages(conversationId).find((x) => x.id === messageId && x.schedule);
    if (!m) throw new TalkError("No such week.", "not_found");
    const s = m.schedule as Schedule;
    if (s.state !== "open") throw new TalkError(s.state === "replaced" ? "There's a newer week below." : "You answered that one already.", "stale");

    store.addTalkMessage({ conversationId, role: "you", text: answer === "yes" ? "Yes, do it" : "Not yet" });
    store.setTalkSchedule(m.id, { ...s, state: answer });
    if (answer === "not_yet") {
        introLater(store, at);
        store.addTalkMessage({ conversationId, role: "timothy", text: "Okay. I'll only work when you start me. Ask me again any time, or switch it on in Settings." });
        return conversation(store, conversationId);
    }
    const changes = applySchedule(s, store, config);
    const pause = deps.work.pausedUntil(at);
    const off = s.projects.filter((p) => p.off && store.getProject(p.id)?.off).map((p) => p.name);
    const text = [
        "Done. I'll work on my own as above.",
        pause ? `${pauseLine(pause.until, at).replace(/^Paused /, "You paused me ")}, and that still holds.` : null,
        off.length ? `${names(off)} ${off.length === 1 ? "stays" : "stay"} switched off.` : null,
    ]
        .filter(Boolean)
        .join(" ");
    const replyId = store.addTalkMessage({ conversationId, role: "timothy", text });
    store.addTalkAction(replyId, "Switched on working on my own", { kind: "settings", changes } satisfies Undo);
    await deps.work.recheck();
    return conversation(store, conversationId);
}

/** Your message, his run, and his reply with what he did, all stored in the current conversation */
export async function talk(deps: TalkDeps, message: string, looking: Looking | null, signal?: AbortSignal, at = new Date()): Promise<TalkView> {
    const conversationId = deps.store.currentConversation();
    deps.store.addTalkMessage({ conversationId, role: "you", text: message, page: looking });
    return run(deps, conversationId, looking, signal, at);
}

/** His run on the conversation so far, and his reply with what he did and the week he proposed */
async function run(deps: TalkDeps, conversationId: number, looking: Looking | null, signal: AbortSignal | undefined, at: Date): Promise<TalkView> {
    const { store } = deps;
    const messages = historyFor(store.talkMessages(conversationId));
    const mine = messages.at(-1)!;
    messages[messages.length - 1] = { role: "user", content: [{ type: "text", text: contextNote(store, looking, at) }, ...mine.content] };

    const settings = deps.config.effective();
    const { model, effort } = settings.models.talk;
    const specs: ToolSpec[] = TALK_TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const byName = new Map(TALK_TOOLS.map((t) => [t.name, t]));
    const done: Done[] = [];
    const proposed: Schedule[] = [];
    const ctx: TalkCtx = { deps, at, signal, done, proposed };
    const calls: TalkToolCall[] = [];
    let reply = "";
    let error: string | null = null;

    try {
        for (let turn = 1; turn <= MAX_TURNS; turn++) {
            const started = performance.now();
            let out;
            try {
                out = await callClaude({ baseUrl: settings.dario.baseUrl, model, effort, thinking: true, system: TALK_SYSTEM, messages, tools: specs, maxTokens: MAX_TOKENS, signal });
            } catch (e) {
                store.recordLlmCall({ purpose: "talk", model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: Math.round(performance.now() - started), ok: false });
                throw e;
            }
            store.recordLlmCall({ purpose: "talk", model: out.model, ...out.usage, durationMs: Math.round(performance.now() - started), ok: true });
            if (out.content.length > 0) messages.push({ role: "assistant", content: out.content });
            const uses = out.content.filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use");
            reply = textOf(out.content).trim();
            if (uses.length === 0 || turn === MAX_TURNS) break;

            const results: ContentBlock[] = [];
            for (const use of uses) {
                const input = (use.input ?? {}) as Record<string, unknown>;
                const tool = byName.get(use.name);
                let content: string;
                let failed = false;
                try {
                    if (!tool) throw new Error(`There is no tool named ${use.name}.`);
                    content = await tool.run(input, ctx);
                } catch (e) {
                    content = (e as Error).message;
                    failed = true;
                }
                calls.push({ name: use.name, input, result: content.length > STORED_RESULT_MAX ? `${content.slice(0, STORED_RESULT_MAX)}…` : content, ...(failed ? { error: true } : {}) });
                results.push({ type: "tool_result", tool_use_id: use.id, content, ...(failed ? { is_error: true } : {}) });
            }
            if (turn + 1 === MAX_TURNS) results.push({ type: "text", text: LAST_TURN });
            messages.push({ role: "user", content: results });
        }
    } catch (e) {
        error = (e as Error).message || "The model didn't answer.";
    }
    if (!reply && !error && done.length === 0) reply = "I didn't get to an answer. Ask me again?";

    const schedule = error ? null : (proposed.at(-1) ?? null);
    if (schedule) replaceOpen(store, conversationId);
    const replyId = store.addTalkMessage({ conversationId, role: "timothy", text: error ? "" : reply, tools: calls, error, schedule });
    for (const d of done) store.addTalkAction(replyId, d.text, d.undo);
    return conversation(store, conversationId);
}

/** Undo under an action line: the inverse through the same services, no model call */
export async function undoAction(deps: TalkDeps, id: number): Promise<TalkView> {
    const action = deps.store.getTalkAction(id);
    if (!action) throw new TalkError("No such action.", "not_found");
    if (action.undo === null) throw new TalkError("That can't be undone.", "no_undo");
    if (action.undoneAt) throw new TalkError("That's undone already.", "undone");
    await undo(deps, action.undo as Undo);
    deps.store.markTalkActionUndone(id);
    return conversation(deps.store);
}
