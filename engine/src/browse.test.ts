import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserDir, captionShots, collectShots, listShots, shotsAsk, withoutShotLines } from "./browse.ts";
import { Decks, renderDeck } from "./deck.ts";
import { dreamSettled, startDream } from "./dreams.ts";
import { handle, type EngineDeps } from "./server.ts";
import type { NewProposal } from "./store.ts";
import { testDeps } from "./testing/deps.ts";
import { FakeDario, toolUse } from "./testing/fakeDario.ts";
import { makeRepo, sh } from "./testing/repo.ts";
import { stepFor } from "./trail.ts";
import { yeConfig, type YeJob, type YeOutcome, type YeRunner } from "./ye.ts";

const dario = new FakeDario();
afterAll(() => dario.stop());

const tempHome = () => mkdtempSync(join(tmpdir(), "heytimothy-home-"));
const job: YeJob = { cwd: "/tmp", prompt: "p", model: "m", effort: "low", darioBaseUrl: "http://d", timeoutMs: 1 };

describe("his own browser", () => {
    test("Ye's config carries a headless, in-memory Playwright that works in its own folder, only when it's on", () => {
        const on = yeConfig(job, "/h/ye/browser") as { mcpServers: Record<string, { command: string; args: string[] }> };
        const server = on.mcpServers.playwright!;
        expect(server.command).toBe("/bin/sh");
        expect(server.args[1]).toContain("--headless");
        expect(server.args[1]).toContain("--isolated");
        expect(server.args[1]).toContain('--output-dir "$0"');
        expect(server.args[2]).toBe("/h/ye/browser");
        expect(yeConfig(job).mcpServers).toEqual({});
    });

    test("a job's screenshots move into its own folder, in order; others stay", () => {
        const home = tempHome();
        const dir = browserDir(home);
        mkdirSync(dir, { recursive: true });
        for (const f of ["build-7-2.png", "build-7-1.png", "build-7-10.png", "build-70-1.png", "page-1.png"]) writeFileSync(join(dir, f), "x");
        expect(collectShots(home, "build-7")).toEqual(["build-7-1.png", "build-7-2.png", "build-7-10.png"]);
        expect(listShots(home, "build-7")).toEqual(["build-7-1.png", "build-7-2.png", "build-7-10.png"]);
        expect(existsSync(join(dir, "build-70-1.png"))).toBe(true);
        expect(existsSync(join(dir, "page-1.png"))).toBe(true);
        expect(collectShots(home, "build-8")).toEqual([]);
    });

    test("captions come from the summary's Screenshots part, which the summary then leaves out", () => {
        const summary = "Added a streak counter.\n\n## Screenshots\n- `build-7-1.png`: the profile page with the streak\n- **build-7-2.png** – the empty state\n\n## How to try it\n1. Open /profile.";
        expect(captionShots(["build-7-1.png", "build-7-2.png", "build-7-3.png"], summary)).toEqual([
            { file: "build-7-1.png", caption: "the profile page with the streak" },
            { file: "build-7-2.png", caption: "the empty state" },
            { file: "build-7-3.png", caption: null },
        ]);
        expect(withoutShotLines(summary, "build-7")).toBe("Added a streak counter.\n\n## How to try it\n1. Open /profile.");
        expect(withoutShotLines("Done.\n\nScreenshots:\nNothing visible changed.", "build-7")).toBe("Done.\n\nScreenshots:\nNothing visible changed.");
    });

    test("the build is told the exact file names, and to stop what it started", () => {
        const ask = shotsAsk("build-12");
        expect(ask).toContain("`build-12-1.png`");
        expect(ask).toContain("run_in_background");
        expect(ask).toContain("KillShell");
    });

    test("the trail says what the browser does in words", () => {
        expect(stepFor("mcp__playwright__browser_navigate", { url: "http://localhost:3000/?token=x" })).toEqual({ text: "Using the app in a browser", kind: null });
        expect(stepFor("mcp__playwright__browser_take_screenshot", {})).toEqual({ text: "Taking a screenshot", kind: null });
        expect(stepFor("try_it", { task: "Sign up" })).toEqual({ text: "Having the app tried out", kind: null });
    });
});

const finished = (result: string): YeOutcome => ({ ok: true, result, turns: 4, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 600 });

describe("the dreamer tries the app", () => {
    const setup = async (central: Record<string, unknown> = {}) => {
        const deps = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } }, ...central });
        const repo = await makeRepo();
        const project = deps.store.createProject({ name: "Lairner", codeFolders: [repo], docFolders: [], people: [] });
        const jobs: YeJob[] = [];
        const runYe: YeRunner = async (j) => {
            jobs.push(j);
            j.onTool?.("mcp__playwright__browser_navigate", { url: "http://localhost:5173" });
            return finished("Signed up fine. The lesson list is empty for a new user, with no hint what to do.");
        };
        return { deps, repo, project, jobs, runYe };
    };
    const proposal = { title: "A first-lesson hint", what: "Show a hint on the empty lesson list.", why: "The tester found it empty.", kind: "feature", size: "S" };

    test("try_it runs Ye with the tester model in the project, and its report goes back to the dreamer", async () => {
        const { deps, project, jobs, runYe } = await setup();
        dario.play([{ reply: [toolUse("a", "try_it", { task: "Sign up as a new user." })] }, { reply: [toolUse("b", "submit_proposals", { proposals: [proposal] })] }]);
        startDream(project.id, { store: deps.store, config: deps.config, runYe });
        await dreamSettled(project.id);

        expect(dario.requests[0]!.tools!.map((t) => t.name)).toContain("try_it");
        expect(dario.requests[0]!.system.map((s) => s.text).join("")).toContain("try_it shows what using it is like");
        expect(jobs).toHaveLength(1);
        expect(jobs[0]).toMatchObject({ cwd: project.codeFolders[0], model: "claude-sonnet-5-5", effort: "medium" });
        expect(jobs[0]!.prompt).toContain("> Sign up as a new user.");
        expect(JSON.stringify(dario.requests[1]!.messages)).toContain("no hint what to do");
        expect(deps.store.proposals(project.id).map((p) => p.title)).toEqual(["A first-lesson hint"]);
        const call = deps.store.db.query("SELECT * FROM llm_call WHERE purpose = 'try_it'").get() as Record<string, number>;
        expect(call).toMatchObject({ project_id: project.id, input_tokens: 400, cache_read_tokens: 600, output_tokens: 200 });
    });

    test("only as many tries as the setting allows; a second is refused", async () => {
        const { deps, project, jobs, runYe } = await setup();
        dario.play([
            { reply: [toolUse("a", "try_it", { task: "One" })] },
            { reply: [toolUse("b", "try_it", { task: "Two" })] },
            { reply: [toolUse("c", "submit_proposals", { proposals: [proposal] })] },
        ]);
        startDream(project.id, { store: deps.store, config: deps.config, runYe });
        await dreamSettled(project.id);
        expect(jobs).toHaveLength(1);
        expect(JSON.stringify(dario.requests[2]!.messages)).toContain("You've used your try");
    });

    test("no try_it when the browser is off, tries are 0, or there's no Ye", async () => {
        for (const central of [{ browser: { enabled: false } }, { dream: { tryIts: 0 } }]) {
            const { deps, project, runYe } = await setup(central);
            dario.play([{ reply: [toolUse("a", "submit_proposals", { proposals: [proposal] })] }]);
            startDream(project.id, { store: deps.store, config: deps.config, runYe });
            await dreamSettled(project.id);
            expect(dario.requests[0]!.tools!.map((t) => t.name)).not.toContain("try_it");
        }
        const { deps, project } = await setup();
        dario.play([{ reply: [toolUse("a", "submit_proposals", { proposals: [proposal] })] }]);
        startDream(project.id, { store: deps.store, config: deps.config });
        await dreamSettled(project.id);
        expect(dario.requests[0]!.tools!.map((t) => t.name)).not.toContain("try_it");
    });

    test("a tester that leaves the repo changed is said so; a failed try says why", async () => {
        const { deps, project, repo } = await setup();
        const runYe: YeRunner = async () => {
            await sh(repo, "echo x > stray.log");
            return { ok: false, result: "", error: "Stopped after 20 minutes.", turns: 0, inputTokens: 0, outputTokens: 0 };
        };
        dario.play([{ reply: [toolUse("a", "try_it", { task: "Look" })] }, { reply: [toolUse("b", "submit_proposals", { proposals: [proposal] })] }]);
        startDream(project.id, { store: deps.store, config: deps.config, runYe });
        await dreamSettled(project.id);
        const said = JSON.stringify(dario.requests[1]!.messages);
        expect(said).toContain("The try didn't work: Stopped after 20 minutes.");
        expect(said).toContain("left");
        expect(said).toContain("changed");
    });
});

const idea = (title: string): NewProposal => ({ title, what: "Show how many days in a row you practised. It keeps people coming back.", why: "Y", kind: "feature", size: "S", urgent: false });

describe("screenshots of a build, and the weekly presentation", () => {
    const call = (deps: EngineDeps, path: string, method = "GET") => handle(new Request(`http://127.0.0.1${path}`, { method, headers: { authorization: "Bearer t" } }), deps);

    async function builtWithShots() {
        const home = tempHome();
        const jobs: YeJob[] = [];
        const ye: YeRunner = async (j) => {
            jobs.push(j);
            const shot = j.prompt.match(/`(build-\d+)-1\.png`/)?.[1];
            const branch = j.prompt.match(/`(timothy\/[^`]+)`/)![1]!;
            await sh(j.cwd, `git switch -qc ${branch} && echo 'export const s = 1;' > s.ts && git add -A && git commit -qm streak && git switch -q main`);
            if (shot) {
                mkdirSync(browserDir(home), { recursive: true });
                writeFileSync(join(browserDir(home), `${shot}-1.png`), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
            }
            return finished(`Added a streak counter.\n\n## Screenshots\n- ${shot}-1.png: the streak on the profile page\n\n## How to try it\n1. Open \`/profile\`.`);
        };
        const deps = testDeps({ dario: { baseUrl: dario.url }, models: { dreamer: { model: "claude-haiku-5-5", effort: "low" } } }, "t", ye);
        deps.builds.home = home;
        deps.reviews.home = home;
        const repo = await makeRepo();
        const project = deps.store.createProject({ name: "Lairner", codeFolders: [repo], docFolders: [], people: [] });
        const run = deps.store.startDreamRun(project.id);
        deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: [idea("Streaks"), idea("Dark mode")] });
        const [streaks] = deps.store.proposals(project.id).reverse();
        deps.store.decide(streaks!.id, "go", "you");
        await deps.work.start("work");
        await deps.work.settled();
        return { deps: { ...deps, home, decks: new Decks(deps.store, deps.config, deps.freeze, home) }, jobs, project };
    }

    test("the build is asked for screenshots; its review shows them with captions, and the summary without them", async () => {
        const { deps, jobs } = await builtWithShots();
        expect(jobs[0]!.prompt).toContain("## Show it");
        const [review] = deps.reviews.list().waiting;
        expect(review!.shots).toEqual([{ file: `build-${review!.buildId}-1.png`, caption: "the streak on the profile page" }]);
        expect(review!.summary).toBe("Added a streak counter.");
        expect(review!.tryIt).toBe("1. Open `/profile`.");
        const img = await call(deps, `/shots/build-${review!.buildId}/build-${review!.buildId}-1.png`);
        expect(img.status).toBe(200);
        expect(img.headers.get("content-type")).toBe("image/png");
        expect((await call(deps, `/shots/build-${review!.buildId}/build-999-1.png`)).status).toBe(404);
    });

    test("no screenshots are asked for when they're off", async () => {
        const home = tempHome();
        const jobs: YeJob[] = [];
        const deps = testDeps({ build: { screenshots: false } }, "t", async (j) => (jobs.push(j), finished("x")));
        deps.builds.home = home;
        const repo = await makeRepo();
        const project = deps.store.createProject({ name: "P", codeFolders: [repo], docFolders: [], people: [] });
        const run = deps.store.startDreamRun(project.id);
        deps.store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: [idea("A")] });
        deps.store.decide(deps.store.proposals(project.id)[0]!.id, "go", "you");
        await deps.work.start("work");
        await deps.work.settled();
        expect(jobs[0]!.prompt).not.toContain("## Show it");
    });

    test("the presentation: the presenter's words, the screenshot inside the file, and the week's ideas", async () => {
        const { deps } = await builtWithShots();
        const review = deps.reviews.list().waiting[0]!;
        dario.play([
            {
                reply: [
                    toolUse("a", "submit_deck", {
                        opening: "I built one thing this week.",
                        changes: [{ buildId: review.buildId, headline: "See your streak on your profile", text: "Open your profile to see how many days in a row you practised." }],
                    }),
                ],
            },
        ]);
        const made = await call(deps, "/weeks/current/deck", "POST");
        expect(made.status).toBe(202);
        const { deck } = (await made.json()) as { deck: { weekId: number; state: string } };
        expect(deck.state).toBe("making");
        await deps.decks.settled(deck.weekId);

        expect(JSON.stringify(dario.requests[0]!.messages)).toContain("the streak on the profile page");
        const res = await call(deps, `/weeks/${deck.weekId}/deck`);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain("I built one thing this week.");
        expect(html).toContain("See your streak on your profile");
        expect(html).toContain("data:image/png;base64,iVBORw==");
        expect(html).toContain("the streak on the profile page");
        expect(html).toContain("Dark mode");
        expect(html).toContain("Waiting for your review");
        expect(html).toContain("<code>/profile</code>");
        const week = ((await (await call(deps, "/presentation")).json()) as { weeks: { id: number; deck: { state: string; slides: number } | null }[] }).weeks[0]!;
        expect(week).toMatchObject({ id: deck.weekId, deck: { state: "ready", slides: 4 } });
    });

    test("without the presenter the slides use the idea's own words, and say so", async () => {
        const { deps } = await builtWithShots();
        dario.play([{ status: 400, message: "nope" }]);
        const { deck } = (await (await call(deps, "/weeks/current/deck", "POST")).json()) as { deck: { weekId: number } };
        await deps.decks.settled(deck.weekId);
        const html = await (await call(deps, `/weeks/${deck.weekId}/deck`)).text();
        expect(html).toContain("<h2>Streaks</h2>");
        expect(html).toContain("Show how many days in a row you practised.");
        expect(deps.store.getDeck(deck.weekId)).toMatchObject({ state: "ready", note: expect.stringContaining("presenter didn't answer") });
    });

    test("an open freeze's week gets its presentation once, by itself", async () => {
        const { deps } = await builtWithShots();
        dario.play([{ status: 400, message: "nope" }]);
        deps.decks.tick();
        expect(deps.store.getDeck(1)).toBeNull();
        const freeze = deps.freeze.open();
        deps.decks.tick();
        deps.decks.tick();
        await deps.decks.settled(freeze.id);
        expect(deps.store.decks().map((d) => d.weekId)).toEqual([freeze.id]);
        expect(deps.store.getDeck(freeze.id)!.state).toBe("ready");
    });

    test("text in a deck is escaped", () => {
        const html = renderDeck({ label: "Dec 14 – 21", opening: "<script>x</script>", stats: "s", changes: [], ideas: [{ project: "P&Q", logo: null, items: [{ title: "<b>", status: "Go" }] }], madeAt: new Date().toISOString() });
        expect(html).not.toContain("<script>x</script>");
        expect(html).toContain("&lt;script&gt;");
        expect(html).toContain("P&amp;Q");
    });
});
