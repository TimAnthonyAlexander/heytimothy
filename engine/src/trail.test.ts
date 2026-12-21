import { describe, expect, test } from "bun:test";
import { commandStep, endTrail, maskSecrets, pushStep, recentSteps, stepFor, tallyOf } from "./trail.ts";
import { parseSummary, readEvents } from "./ye.ts";

describe("trail", () => {
    const folders = { code: ["/Users/tim/lairner"], docs: ["/Users/tim/notes"] };
    const text = (tool: string, input: unknown) => stepFor(tool, input, folders)?.text;

    test("tool calls read as plain words, without file names, patterns or commands", () => {
        expect(stepFor("Read", { path: "/Users/tim/lairner/src/app.ts" }, folders)).toEqual({ text: "Reading the code", kind: "read" });
        expect(text("read_file", { path: "/Users/tim/notes/plan.md" })).toBe("Reading the documents");
        expect(text("read_file", { path: "README.md" })).toBe("Reading the code");
        expect(stepFor("read_file", { path: "plan.md" }, { code: [], docs: ["/n"] })?.text).toBe("Reading the documents");
        expect(stepFor("Edit", { path: "/Users/tim/lairner/src/app.ts" }, folders)).toEqual({ text: "Editing", kind: "edit" });
        expect(stepFor("Grep", { pattern: "streak" }, folders)).toEqual({ text: "Searching", kind: "search" });
        expect(stepFor("Bash", { command: "git commit -qm 'Add funnel'" }, folders)).toEqual({ text: "Committing", kind: "command" });
        expect(text("WebFetch", { url: "https://example.com/?token=abc" })).toBe("Reading on the web");
        expect(stepFor("TodoWrite", { todos: [] }, folders)).toBeNull();
    });

    test("a shell command by what it does; in a chain, what matters most", () => {
        expect(commandStep("bun test src/funnel.test.ts")).toBe("Running the tests");
        expect(commandStep("cd /x && bun test")).toBe("Running the tests");
        expect(commandStep("npm run test:unit -- --watch=false")).toBe("Running the tests");
        expect(commandStep("php artisan test --filter Funnel")).toBe("Running the tests");
        expect(commandStep("CI=1 npx vitest run")).toBe("Running the tests");
        expect(commandStep("python3 -m pytest -q")).toBe("Running the tests");
        expect(commandStep("bunx tsc --noEmit -p .")).toBe("Type-checking");
        expect(commandStep("bun run typecheck")).toBe("Type-checking");
        expect(commandStep("bun install")).toBe("Installing dependencies");
        expect(commandStep("git add -A && git commit -m 'Add x; and y'")).toBe("Committing");
        expect(commandStep("cd /private/tmp/ht-shake/sandbox && git checkout -q main && git branch -a")).toBe("Switching branches");
        expect(commandStep('git stash push --include-untracked -m "Hey Timothy: your changes from Dec 19, set aside to build X" && git status')).toBe("Setting your old changes aside");
        expect(commandStep("cd '/Users/tim/my app' && git stash pop stash@{1}")).toBe("Putting your changes back");
        expect(commandStep("git status && git diff --stat")).toBe("Looking at the changes");
        expect(commandStep("rg -n streak src | head -20")).toBe("Searching");
        expect(commandStep("ls -la && cat package.json")).toBe("Reading the code");
        expect(commandStep("mysql -uroot -p'hunter2' lairner -e 'select 1'")).toBe("Working with the database");
        expect(commandStep("git commit -F - <<'EOF'\nRun pytest in CI\n\nmake test faster\nEOF")).toBe("Committing");
        expect(commandStep("./scripts/deploy.sh --prod")).toBe("Running a command");
        expect(commandStep("cd /x && echo hi")).toBe("Running a command");
    });

    test("repeats collapse into one step that keeps when it began; a tally counts every call", () => {
        const key = "build:97";
        const t0 = new Date("2026-12-21T10:00:00Z");
        pushStep(key, stepFor("Read", { path: "/a" }, folders), t0);
        pushStep(key, stepFor("Read", { path: "/b" }, folders), new Date(t0.getTime() + 2000));
        pushStep(key, stepFor("Bash", { command: "ls" }, folders), new Date(t0.getTime() + 3000));
        pushStep(key, stepFor("Bash", { command: "git commit -m x" }, folders), new Date(t0.getTime() + 4000));
        pushStep(key, stepFor("Bash", { command: "git commit -m x --no-verify" }, folders), new Date(t0.getTime() + 40_000));
        pushStep(key, stepFor("TodoWrite", {}, folders));
        const steps = recentSteps(key);
        expect(steps.map((s) => [s.text, s.count])).toEqual([
            ["Committing", 2],
            ["Looking around", 1],
            ["Reading the code", 2],
        ]);
        // The step began with its first call; `last` moves with each call, `id` stays
        expect(steps[0]!.at).toBe(new Date(t0.getTime() + 4000).toISOString());
        expect(steps[0]!.last).toBe(steps[0]!.id + 1);
        expect(tallyOf(key)).toEqual({ reads: 2, searches: 0, edits: 0, commands: 3 });
        endTrail(key);
        expect(recentSteps(key)).toEqual([]);
        expect(tallyOf(key)).toBeNull();
    });

    test("dreams side by side: their steps merge, the same words next to each other collapse, tallies add up", () => {
        pushStep("dream:91", { text: "Reading the code", kind: "read" });
        pushStep("dream:92", { text: "Reading the code", kind: "read" });
        pushStep("dream:92", { text: "Searching", kind: "search" });
        expect(recentSteps(["dream:91", "dream:92"]).map((s) => [s.text, s.count])).toEqual([
            ["Searching", 1],
            ["Reading the code", 2],
        ]);
        expect(tallyOf(["dream:91", "dream:92"])).toEqual({ reads: 2, searches: 1, edits: 0, commands: 0 });
        endTrail("dream:91");
        endTrail("dream:92");
    });

    test("keeps the newest steps, newest first, until the run ends", () => {
        for (let i = 1; i <= 40; i++) pushStep("build:99", { text: `Step ${i}`, kind: null });
        pushStep("build:99", null);
        expect(recentSteps("build:99", 3).map((s) => s.text)).toEqual(["Step 40", "Step 39", "Step 38"]);
        expect(recentSteps("build:99", 100)).toHaveLength(30);
        endTrail("build:99");
    });

    test("secrets are masked in anything that may hold a command line", () => {
        expect(maskSecrets("mysql -uroot -p'hunter2' lairner")).toBe("mysql -uroot -p••• lairner");
        expect(maskSecrets('mysql -u root -p"s3cr3t" -h db')).toBe("mysql -u root -p••• -h db");
        expect(maskSecrets("mysql -psecret db")).toBe("mysql -p••• db");
        expect(maskSecrets("mkdir -p src/a && cp -r x y")).toBe("mkdir -p src/a && cp -r x y");
        expect(maskSecrets("pg_dump --password=hunter2 --host x")).toBe("pg_dump --password=••• --host x");
        expect(maskSecrets("tool --password hunter2 --api-key=abc123")).toBe("tool --password ••• --api-key=•••");
        expect(maskSecrets("DB_PASSWORD=hunter2 GITHUB_TOKEN='ghp_x' bun run dev")).toBe("DB_PASSWORD=••• GITHUB_TOKEN=••• bun run dev");
        expect(maskSecrets("MYSQL_PWD=hunter2 mysql")).toBe("MYSQL_PWD=••• mysql");
        expect(maskSecrets("git clone https://tim:ghp_abc@github.com/x/y.git")).toBe("git clone https://tim:•••@github.com/x/y.git");
        expect(maskSecrets("curl 'https://api.x.com/v1?user=tim&access_token=abc.def&page=2'")).toBe("curl 'https://api.x.com/v1?user=tim&access_token=•••&page=2'");
        expect(maskSecrets("curl -u tim:hunter2 https://x")).toBe("curl -u tim:••• https://x");
        expect(maskSecrets('curl -H "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc"')).toBe('curl -H "Authorization: Bearer •••"');
        expect(maskSecrets("Running the tests")).toBe("Running the tests");
        // Prose (a build's summary goes through it too) stays as it was
        expect(maskSecrets("Uses token authentication; set bypass=true in config and -p is gone.")).toBe("Uses token authentication; set bypass=true in config and -p is gone.");
        // Whatever reaches the trail goes through it
        pushStep("build:98", { text: "Running mysql -p'hunter2'", kind: "command" });
        expect(recentSteps("build:98")[0]!.text).toBe("Running mysql -p•••");
        endTrail("build:98");
    });

    test("Ye's stream: tool starts as they come, the summary from the last line", async () => {
        const lines = [
            { type: "turn.start" },
            { type: "tool.start", id: "1", name: "Read", args: { path: "/x/a.ts" } },
            { type: "tool.end", id: "1", name: "Read", result: { content: 'says "tool.start" inside' } },
            { type: "tool.start", id: "2", name: "Bash", args: { command: "bun test" } },
            { type: "result", ok: true, result: "Done.", sessionId: "s", turns: 2, usage: { inputTokens: 5, outputTokens: 1 } },
        ].map((l) => JSON.stringify(l) + "\n");
        // Split mid-line, as a pipe would
        const text = lines.join("");
        const chunks = [text.slice(0, 50), text.slice(50, 140), text.slice(140)];
        const stream = new ReadableStream<Uint8Array>({
            start(c) {
                for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
                c.close();
            },
        });
        const seen: string[] = [];
        const tail = await readEvents(stream, (name) => seen.push(name));
        expect(seen).toEqual(["Read", "Bash"]);
        expect(parseSummary(tail)).toMatchObject({ ok: true, result: "Done.", turns: 2 });
    });
});
