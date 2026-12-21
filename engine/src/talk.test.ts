import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { dreamerPrompt } from "./roles/dreamer.ts";
import { handle } from "./server.ts";
import type { NewProposal } from "./store.ts";
import { historyFor } from "./talk.ts";
import { pauseLine, pauseUntil } from "./talkTools.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario, toolUse, type FakeStep } from "./testing/fakeDario.ts";

const dario = new FakeDario();
afterAll(() => dario.stop());

const idea = (over: Partial<NewProposal>): NewProposal => ({ title: "T", what: "W", why: "Y", kind: "feature", size: "S", urgent: false, ...over });

type View = { id: number; messages: { id: number; role: string; text: string; error: string | null; actions: { id: number; text: string; undoable: boolean; undone: boolean }[] }[] };

let deps: ReturnType<typeof testDeps>;
beforeEach(() => {
    deps = testDeps({ dario: { baseUrl: dario.url } });
});

const call = async (path: string, body?: unknown) => {
    const res = await handle(
        new Request(`http://127.0.0.1${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: "Bearer t" } }),
        deps,
    );
    return { status: res.status, body: (await res.json()) as { conversation: View; error?: string } };
};

const say = async (message: string, steps: FakeStep[], page?: unknown) => {
    dario.play(steps);
    const res = await call("/talk", { message, page });
    expect(res.status).toBe(200);
    return res.body.conversation;
};

/** A project with ideas in it, as a dream would leave them */
function seed(name: string, ideas: NewProposal[]) {
    const project = deps.store.createProject({ name, codeFolders: ["/tmp"], docFolders: [], people: [] });
    const run = deps.store.startDreamRun(project.id);
    deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: ideas });
    const byTitle = (title: string) => deps.store.proposals(project.id).find((p) => p.title === title)!;
    return { project, byTitle };
}

const text = (t: string): FakeStep => ({ reply: [{ type: "text", text: t }] });
const tools = (...uses: ReturnType<typeof toolUse>[]): FakeStep => ({ reply: uses });
/** The tool results sent back in request `i` */
const results = (i: number) => dario.requests[i]!.messages.at(-1)!.content.filter((b) => b.type === "tool_result") as { content: string; is_error?: boolean }[];
const userText = (i: number) =>
    dario.requests[i]!.messages.filter((m) => m.role === "user")
        .flatMap((m) => m.content)
        .map((b) => b.text)
        .join("\n");

describe("the conversation", () => {
    test("is stored, sent back as history, and starts over on New conversation", async () => {
        await say("What are you up to?", [text("Nothing right now.")]);
        const view = await say("And tomorrow?", [text("I'm paused.")]);
        expect(view.messages.map((m) => [m.role, m.text])).toEqual([
            ["you", "What are you up to?"],
            ["timothy", "Nothing right now."],
            ["you", "And tomorrow?"],
            ["timothy", "I'm paused."],
        ]);
        const sent = dario.requests[0]!.messages;
        expect(sent.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
        expect(sent[1]!.content[0]).toMatchObject({ text: "Nothing right now." });
        expect((await call("/talk")).body.conversation.messages).toHaveLength(4);

        const fresh = await call("/talk/new", {});
        expect(fresh.body.conversation.messages).toEqual([]);
        expect(fresh.body.conversation.id).toBeGreaterThan(view.id);
        // An empty one isn't replaced by another
        expect((await call("/talk/new", {})).body.conversation.id).toBe(fresh.body.conversation.id);
        await say("Hi", [text("Hi.")]);
        expect(dario.requests[0]!.messages).toHaveLength(1);
    });

    test("history is text with what he did, capped, starting with you", () => {
        const msg = (id: number, role: "you" | "timothy", t: string, actions: string[] = [], error: string | null = null) => ({
            id,
            conversationId: 1,
            at: "",
            role,
            text: t,
            page: null,
            tools: [],
            error,
            actions: actions.map((a, i) => ({ id: i, messageId: id, text: a, undo: null, undoneAt: null })),
            hidden: false,
            schedule: null,
        });
        const h = historyFor([msg(1, "you", "Go on Offline"), msg(2, "timothy", "Done.", ["Said Go to Offline lessons"]), msg(3, "you", "Again"), msg(4, "timothy", "", [], "dario down"), msg(5, "you", "Hello?")]);
        expect(h.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
        expect(h[1]!.content).toEqual([{ type: "text", text: "Done." }]);
        expect(h[2]!.content.map((b) => (b as { text: string }).text)).toEqual(["(What you did with your last reply, shown under it: Said Go to Offline lessons.)\n\nAgain", "Hello?"]);

        const long = Array.from({ length: 40 }, (_, i) => msg(i + 1, i % 2 ? "timothy" : "you", "x".repeat(3000)));
        const capped = historyFor(long);
        expect(capped.length).toBeLessThan(15);
        expect(capped[0]!.role).toBe("user");
    });

    test("the page you're looking at and the time reach the prompt", async () => {
        const { project, byTitle } = seed("Lairner", [idea({ title: "Offline lessons" })]);
        const id = byTitle("Offline lessons").id;
        await say("Go on this one", [text("Okay.")], { path: `/projects/${project.id}`, projectId: project.id, ideaId: id });
        const note = (dario.requests[0]!.messages.at(-1)!.content[0] as { text: string }).text;
        expect(note).toContain(`Lairner's page (project ${project.id})`);
        expect(note).toContain(`the idea "Offline lessons" (idea ${id} in Lairner, open)`);
        expect(note).toMatch(/^Now: \w+day, /);
        expect((await call("/talk", { message: "x", page: { path: 3 } })).status).toBe(400);
    });

    test("every call is recorded as talk, and he stops after a few turns with a reply", async () => {
        seed("Lairner", []);
        const loop = Array.from({ length: 8 }, (_, i) => tools(toolUse(`t${i}`, "list_projects", {})));
        const view = await say("Look around", loop);
        expect(dario.requests).toHaveLength(6);
        expect(userText(5)).toContain("This is your last step");
        expect(view.messages.at(-1)!.text).toBe("I didn't get to an answer. Ask me again?");
        const talkCalls = deps.store.db.query("SELECT COUNT(*) AS n FROM llm_call WHERE purpose = 'talk'").get() as { n: number };
        expect(talkCalls.n).toBe(6);
        const stored = deps.store.talkMessages(view.id).at(-1)!;
        expect(stored.tools).toHaveLength(5);
        expect(stored.tools[0]).toMatchObject({ name: "list_projects" });
    });
});

describe("read tools", () => {
    test("ideas, projects, settings and the freeze, from the harness", async () => {
        const a = seed("Lairner", [idea({ title: "Offline lessons" }), idea({ title: "Dark mode" })]);
        seed("Ollie", [idea({ title: "Shop" })]);
        deps.freeze.decide(a.byTitle("Dark mode").id, "go");
        deps.config.setForProject(a.project.id, "freeze.bar", "anything");
        await say("What's open in Lairner?", [
            tools(
                toolUse("a", "list_ideas", { projectId: a.project.id, status: ["open"] }),
                toolUse("b", "list_projects", {}),
                toolUse("c", "get_settings", { projectId: a.project.id }),
                toolUse("d", "get_freeze", {}),
                toolUse("e", "get_idea", { ideaId: 999 }),
            ),
            text("One: Offline lessons."),
        ]);
        const [ideas, projects, settings, freeze, missing] = results(1);
        expect(JSON.parse(ideas!.content).ideas.map((i: { title: string }) => i.title)).toEqual(["Offline lessons"]);
        expect(JSON.parse(projects!.content).find((p: { name: string }) => p.name === "Lairner")).toMatchObject({ on: true, codeFolders: 1, ideas: { open: 1, go: 1 } });
        expect(JSON.parse(settings!.content).find((s: { path: string }) => s.path === "freeze.bar")).toMatchObject({ label: "The bar", value: "anything", origin: "project", inherited: "minor_fixes" });
        expect(JSON.parse(freeze!.content).projects.find((p: { project: string }) => p.project === "Lairner")).toMatchObject({ bar: "anything", waiting: 1 });
        expect(missing).toMatchObject({ is_error: true });
        expect(missing!.content).toContain("no idea 999");
    });

    test("the week: per project the ideas with your decisions, compact; an unknown week is an error", async () => {
        const a = seed("Lairner", [idea({ title: "Offline lessons" }), idea({ title: "Dark mode" })]);
        seed("Ollie", []);
        deps.freeze.decide(a.byTitle("Dark mode").id, "veto");
        await say("What did you do this week?", [tools(toolUse("a", "get_week", {}), toolUse("b", "get_week", { week: 77 })), text("Two ideas in Lairner.")]);
        const [w, missing] = results(1);
        const body = JSON.parse(w!.content);
        expect(body.running).toBe(true);
        expect(body.totals).toMatchObject({ ideas: 2, vetoed: 1, open: 1, built: 0 });
        expect(body.projects).toEqual([
            {
                project: "Lairner",
                bar: "minor_fixes",
                ideas: [
                    { id: a.byTitle("Offline lessons").id, title: "Offline lessons", status: "open" },
                    { id: a.byTitle("Dark mode").id, title: "Dark mode", status: "vetoed" },
                ],
                builds: [],
                tokens: { auto: 0, yours: 0 },
            },
        ]);
        expect(body.nothingIn).toEqual(["Ollie"]);
        expect(missing).toMatchObject({ is_error: true });
    });

    test("now says what waits and when he works next", async () => {
        const a = seed("Lairner", [idea({ title: "Offline lessons" })]);
        deps.freeze.decide(a.byTitle("Offline lessons").id, "go");
        await say("What's next?", [tools(toolUse("a", "get_now", {})), text("Offline lessons.")]);
        const now = JSON.parse(results(1)[0]!.content);
        expect(now.queue).toEqual([{ ideaId: a.byTitle("Offline lessons").id, title: "Offline lessons", project: "Lairner", blocked: expect.any(String) }]);
        expect(now.next).toEqual({ kind: "manual" });
        expect(now.pause).toBeNull();
    });
});

describe("actions", () => {
    test("a decision goes through the freeze service, shows as a line, and Undo takes it back", async () => {
        const a = seed("Lairner", [idea({ title: "Offline lessons" })]);
        const id = a.byTitle("Offline lessons").id;
        const view = await say("Go on offline lessons", [tools(toolUse("a", "decide_idea", { ideaId: id, decision: "go" })), text("Done, it's in the queue.")]);
        expect(deps.store.getProposal(id)).toMatchObject({ status: "go", decidedBy: "you" });
        const reply = view.messages.at(-1)!;
        expect(reply.actions).toEqual([{ id: expect.any(Number), text: "Said Go to Offline lessons", undoable: true, undone: false }]);

        const undone = await call(`/talk/actions/${reply.actions[0]!.id}/undo`, {});
        expect(undone.body.conversation.messages.at(-1)!.actions[0]).toMatchObject({ undone: true });
        expect(deps.store.getProposal(id)!.status).toBe("open");
        expect((await call(`/talk/actions/${reply.actions[0]!.id}/undo`, {})).status).toBe(409);
        expect((await call("/talk/actions/999/undo", {})).status).toBe(404);

        // He sees what he did, and that you undid it
        await say("Thanks", [text("Sure.")]);
        expect(userText(0)).toContain("Said Go to Offline lessons (the user undid it).)\n\nThanks");
    });

    test("what the buttons refuse, he's refused too", async () => {
        const a = seed("Ollie", [idea({ title: "Shop" })]);
        deps.freeze.open();
        await deps.work.switchProject(a.project.id, false);
        const view = await say("Build everything, and dream about Ollie", [
            tools(toolUse("a", "start_work", { kind: "work" }), toolUse("b", "start_work", { kind: "dream", projectId: a.project.id }), toolUse("c", "change_freeze", { action: "open" }), toolUse("d", "resume", {})),
            text("I can't right now."),
        ]);
        const r = results(1);
        expect(r.map((x) => x.is_error)).toEqual([true, true, true, true]);
        expect(r[0]!.content).toBe("Close the freeze first.");
        expect(r[1]!.content).toContain("Ollie is switched off");
        expect(r[2]!.content).toBe("A freeze is already open.");
        expect(view.messages.at(-1)!.actions).toEqual([]);
        expect(deps.work.current()).toBeNull();
        expect(deps.store.talkMessages(view.id).at(-1)!.tools.map((t) => t.error)).toEqual([true, true, true, true]);
    });

    test("pause until tomorrow morning, and Undo resumes", async () => {
        const view = await say("Don't use my tokens today", [tools(toolUse("a", "pause", { until: "tomorrow_morning" })), text("Paused.")]);
        const until = deps.work.pausedUntil();
        expect(until).not.toBeNull();
        expect(new Date(until!.until!).getHours()).toBe(9);
        const line = view.messages.at(-1)!.actions[0]!;
        expect(line.text).toBe("Paused until tomorrow at 9:00 AM");
        await call(`/talk/actions/${line.id}/undo`, {});
        expect(deps.work.paused()).toBe(false);
    });

    test("switching a project off and a setting per project, each undone to what it was", async () => {
        const a = seed("Ollie", []);
        const view = await say("Leave Ollie alone and let anything through in it", [
            tools(toolUse("a", "switch_project", { projectId: a.project.id, on: false }), toolUse("b", "set_setting", { projectId: a.project.id, path: "freeze.bar", value: "anything" }), toolUse("c", "set_setting", { path: "no.such", value: 1 })),
            text("Done."),
        ]);
        expect(deps.store.getProject(a.project.id)!.off).toBe(true);
        expect(deps.config.effective(a.project.id).freeze.bar).toBe("anything");
        expect(results(1)[2]).toMatchObject({ is_error: true });
        const [off, bar] = view.messages.at(-1)!.actions;
        expect([off!.text, bar!.text]).toEqual(["Switched Ollie off", "Set The bar in Ollie to anything"]);
        await call(`/talk/actions/${off!.id}/undo`, {});
        await call(`/talk/actions/${bar!.id}/undo`, {});
        expect(deps.store.getProject(a.project.id)!.off).toBe(false);
        expect(deps.config.describe(a.project.id).find((s) => s.path === "freeze.bar")).toMatchObject({ value: "minor_fixes", origin: "default" });
    });

    test("a direction for a project reaches the dreamer", async () => {
        const a = seed("Lairner", []);
        const view = await say("Try more subscription stuff in Lairner", [tools(toolUse("a", "set_direction", { projectId: a.project.id, direction: "try more subscription stuff" })), text("Set.")]);
        expect(view.messages.at(-1)!.actions[0]!.text).toBe("Set Lairner's direction: “try more subscription stuff”");
        const direction = deps.config.effective(a.project.id).dream.direction;
        expect(direction).toBe("try more subscription stuff");
        expect(dreamerPrompt({ project: a.project, earlierTitles: [], direction })).toContain("The owner's direction for ideas: try more subscription stuff");
        expect(dreamerPrompt({ project: a.project, earlierTitles: [] })).not.toContain("direction");
        await call(`/talk/actions/${view.messages.at(-1)!.actions[0]!.id}/undo`, {});
        expect(deps.config.effective(a.project.id).dream.direction).toBe("");
    });

    test("a rework goes to the reviser, and Undo puts the idea back as it was", async () => {
        const a = seed("Lairner", [idea({ title: "Offline mode", what: "Build it.", size: "M" })]);
        const id = a.byTitle("Offline mode").id;
        const view = await say("Make that about search instead", [
            tools(toolUse("a", "rework_idea", { ideaId: id, feedback: "Offline mode exists. Make it about search." })),
            tools(toolUse("r", "submit_proposal", { title: "Faster search", what: "Index sets by name.", why: "Search is slow.", kind: "feature", size: "S" })),
            text("Reworked it into Faster search."),
        ]);
        expect(JSON.stringify(dario.requests[1]!.messages)).toContain("Offline mode exists. Make it about search.");
        expect(deps.store.getProposal(id)).toMatchObject({ title: "Faster search", size: "S" });
        const line = view.messages.at(-1)!.actions[0]!;
        expect(line).toMatchObject({ text: "Reworked Faster search", undoable: true });
        await call(`/talk/actions/${line.id}/undo`, {});
        expect(deps.store.getProposal(id)).toMatchObject({ title: "Offline mode", what: "Build it.", size: "M" });
    });

    test("what he came back with, and a failed build tried again", async () => {
        const a = seed("Lairner", [idea({ title: "Offline lessons" })]);
        const id = a.byTitle("Offline lessons").id;
        deps.freeze.decide(id, "go");
        const build = deps.store.startBuild({ proposalId: id, projectId: a.project.id, branch: "b", model: "m" });
        deps.store.finishBuild(build.id, { ok: false, error: "Ye crashed", branches: [], problems: [], turns: 1, inputTokens: 0, outputTokens: 0 });
        const view = await say("What happened, and try it again", [tools(toolUse("a", "get_now", {}), toolUse("b", "retry_build", { buildId: build.id })), text("It failed; it's queued again.")]);
        const now = JSON.parse(results(1)[0]!.content);
        expect(now.cameBackWith.dreams[0]).toMatchObject({ project: "Lairner", ideas: [{ id, title: "Offline lessons", status: "go" }] });
        expect(now.failedBuilds[0]).toMatchObject({ buildId: build.id, error: "Ye crashed" });
        expect(view.messages.at(-1)!.actions[0]).toMatchObject({ text: "Put Offline lessons back in the queue", undoable: false });
        expect((await deps.work.now()).queue.map((q) => q.proposal.id)).toEqual([id]);
    });

    test("old changes can only be answered when he asks", async () => {
        const a = seed("Lairner", []);
        await say("Leave my changes alone", [tools(toolUse("a", "answer_old_changes", { projectId: a.project.id, answer: "leave" })), text("He isn't asking.")]);
        expect(results(1)[0]).toMatchObject({ is_error: true, content: "There's no question about changes in Lairner." });
    });
});

describe("pause choices", () => {
    // Monday 2026-12-21, 15:00 local time
    const MON = new Date(2026, 11, 21, 15, 0);
    test("as the app offers them, and an ISO time in the future", () => {
        expect(pauseUntil("rest_of_today", MON)).toEqual(new Date(2026, 11, 22, 0, 0));
        expect(pauseUntil("tomorrow_morning", MON)).toEqual(new Date(2026, 11, 22, 9, 0));
        expect(pauseUntil("monday_morning", MON)).toEqual(new Date(2026, 11, 28, 9, 0));
        expect(pauseUntil("monday_morning", new Date(2026, 11, 23, 15, 0))).toEqual(new Date(2026, 11, 28, 9, 0));
        expect(pauseUntil("until_resume", MON)).toBeNull();
        expect(() => pauseUntil("2020-01-01T00:00:00Z", MON)).toThrow("already passed");
        expect(() => pauseUntil("soonish", MON)).toThrow("until must be");
        expect(pauseLine(new Date(2026, 11, 22, 0, 0).toISOString(), MON)).toBe("Paused for the rest of today");
        expect(pauseLine(new Date(2026, 11, 24, 9, 0).toISOString(), MON)).toBe("Paused until Thursday at 9:00 AM");
        expect(pauseLine(null, MON)).toBe("Paused until you resume");
    });
});
