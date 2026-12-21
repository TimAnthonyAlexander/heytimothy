import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endTrail, pushStep, recentSteps, shortPath, stepFor } from "./trail.ts";
import { parseSummary, readEvents } from "./ye.ts";

describe("trail", () => {
    const roots = ["/Users/tim/lairner"];

    test("tool calls read as steps, paths from the project's folder", () => {
        expect(stepFor("Read", { path: "/Users/tim/lairner/src/app.ts" }, roots)).toBe("Reading src/app.ts");
        expect(stepFor("read_file", { path: "README.md" }, roots)).toBe("Reading README.md");
        expect(stepFor("Bash", { command: "git commit -qm 'Add funnel'" }, roots)).toBe("Committing");
        expect(stepFor("Bash", { command: "bun test src/funnel.test.ts" }, roots)).toBe("Running bun test src/funnel.test.ts");
        expect(stepFor("search", { pattern: "streak" }, roots)).toBe('Searching for "streak"');
        expect(stepFor("TodoWrite", { todos: [] }, roots)).toBeNull();
    });

    test("Ye's `cd <repo> &&` prefix is skipped, and setting changes aside or putting them back is said plainly", () => {
        expect(stepFor("Bash", { command: "cd /private/tmp/ht-shake/sandbox && git checkout -q main && git branch -a" }, roots)).toBe("Switching branches");
        expect(stepFor("Bash", { command: 'git stash push --include-untracked -m "Hey Timothy: your changes from Dec 19, set aside to build X" && git status' }, roots)).toBe("Setting your old changes aside");
        expect(stepFor("Bash", { command: "cd '/Users/tim/my app' && git stash pop stash@{1}" }, roots)).toBe("Putting your changes back");
        expect(stepFor("Bash", { command: "cd /x && bun test" }, roots)).toBe("Running bun test");
    });

    test("a path given as the folder's real path is shortened too", () => {
        const dir = mkdtempSync(join(tmpdir(), "heytimothy-trail-"));
        expect(shortPath(`${realpathSync(dir)}/src/a.ts`, [dir])).toBe("src/a.ts");
    });

    test("several folders: the folder's name leads; outside them, home is ~", () => {
        expect(shortPath("/code/api/src/x.ts", ["/code/api", "/code/web"])).toBe("api/src/x.ts");
        expect(shortPath("/Users/tim/other/x.ts", roots)).toBe("~/other/x.ts");
    });

    test("keeps the newest steps, newest first, until the run ends", () => {
        for (let i = 1; i <= 10; i++) pushStep("build:99", `Step ${i}`);
        pushStep("build:99", null);
        expect(recentSteps("build:99", 3).map((s) => s.text)).toEqual(["Step 10", "Step 9", "Step 8"]);
        endTrail("build:99");
        expect(recentSteps("build:99")).toEqual([]);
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
