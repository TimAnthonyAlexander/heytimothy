// Timothy's own browser: Playwright's MCP server in Ye's home, headless and with a profile
// kept in memory, so it never touches your Chrome. Ye gets it as its `playwright` tools.
// Screenshots a job is asked to keep are named after the job (`build-12-1.png`) and moved
// into <home>/shots/<job>/ when it's done; everything else the server writes is pruned.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

export const PLAYWRIGHT_MCP = "@playwright/mcp@0.0.88";
const PRUNE_AFTER_MS = 24 * 60 * 60_000;
const MAX_SHOTS = 6;

export const browserDir = (home: string): string => join(home, "ye", "browser");
export const shotsDir = (home: string, job: string): string => join(home, "shots", job);

/**
 * The server entry for Ye's config. It runs in the browser folder: Playwright resolves a
 * screenshot's file name against its working folder, which would otherwise be the project.
 */
export const browserServer = (dir: string) => ({
    command: "/bin/sh",
    args: [
        "-c",
        `cd "$0" && exec npx -y ${PLAYWRIGHT_MCP} --headless --isolated --ignore-roots --output-dir "$0" --viewport-size 1280x800 --block-service-workers`,
        dir,
    ],
});

/** Removes what the server left there more than a day ago */
export function pruneBrowserDir(dir: string, now = Date.now()): void {
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) {
        const path = join(dir, f);
        try {
            if (now - statSync(path).mtimeMs > PRUNE_AFTER_MS) rmSync(path, { recursive: true, force: true });
        } catch {
            // Gone already
        }
    }
}

const shotName = (job: string) => new RegExp(`^${job.replace(/[^\w-]/g, "")}-(\\d+)\\.(png|jpe?g)$`, "i");

/** Moves a job's screenshots (`<job>-1.png`, …) from the browser folder into its own; returns their names in order */
export function collectShots(home: string, job: string): string[] {
    const from = browserDir(home);
    if (!existsSync(from)) return [];
    const re = shotName(job);
    const found = readdirSync(from)
        .filter((f) => re.test(f))
        .sort((a, b) => Number(a.match(re)![1]) - Number(b.match(re)![1]))
        .slice(0, MAX_SHOTS);
    if (!found.length) return [];
    const to = shotsDir(home, job);
    mkdirSync(to, { recursive: true });
    for (const f of found) renameSync(join(from, f), join(to, f));
    return found;
}

/** A job's kept screenshots, in order */
export function listShots(home: string, job: string): string[] {
    const dir = shotsDir(home, job);
    if (!existsSync(dir)) return [];
    const re = shotName(job);
    return readdirSync(dir)
        .filter((f) => re.test(f))
        .sort((a, b) => Number(a.match(re)![1]) - Number(b.match(re)![1]));
}

export interface Shot {
    readonly file: string;
    readonly caption: string | null;
}

/** The screenshots with what Ye's summary says each shows ("build-12-1.png: the new profile page") */
export function captionShots(files: readonly string[], summary: string | null): Shot[] {
    const lines = (summary ?? "").split("\n");
    return files.map((file) => {
        const line = lines.find((l) => l.includes(file));
        const caption = line
            ?.slice(line.indexOf(file) + file.length)
            .replace(/^[`*_)\]\s]*[:\u2013\u2014-]?\s*/, "")
            .replace(/[*_`]+/g, "")
            .trim();
        // What it shows; anything Ye adds after that ("saved to …") isn't
        return { file, caption: caption?.split(/(?<=[.!?])\s+/)[0]?.replace(/\.$/, "") || null };
    });
}

/** Ye's summary without the lines that list its screenshots, and a "Screenshots" heading left empty */
export function withoutShotLines(summary: string, job: string): string {
    const named = new RegExp(`${job.replace(/[^\w-]/g, "")}-\\d+\\.(png|jpe?g)`, "i");
    const heading = /^\s{0,3}(#{1,6}\s+)?(\*\*|__)?\s*screenshots?\s*(\*\*|__)?\s*:?\s*(\*\*|__)?\s*$/i;
    const isHeading = (l: string) => /^\s{0,3}(#{1,6}\s|\*\*|__)/.test(l);
    const kept = summary.split("\n").filter((l) => !named.test(l));
    return kept
        .filter((l, i) => {
            if (!heading.test(l)) return true;
            const next = kept.slice(i + 1).find((x) => x.trim());
            return next !== undefined && !isHeading(next);
        })
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/** What a build is told about showing its change, when the browser is on */
export const shotsAsk = (job: string): string =>
    [
        "## Show it",
        "If the change shows in the app (a page, a screen, a dialog), take screenshots of it while your branch is checked out, before you switch back:",
        "- The `playwright` tools drive a headless browser of your own, not the owner's Chrome. Nobody watches it.",
        "- If the app isn't running, start what it needs with Bash and `run_in_background: true`, never in the foreground. Stop everything you started with KillShell before you finish, or your run never ends.",
        `- Take 1 to 4 screenshots that show the change, with browser_take_screenshot and the file names \`${job}-1.png\`, \`${job}-2.png\`, and so on (just the name, no folder).`,
        `- In your summary, add a part headed "Screenshots" with one line per file: its name, a colon, and what it shows ("${job}-1.png: the new profile page").`,
        "Skip this for a change nothing visible shows (a refactor, a backend fix), or when the app can't run here; then say so in one line.",
        "What the browser shows that has nothing to do with your change (a missing favicon, other console noise) is not a PROBLEM.",
    ].join("\n");

/** Told to the Ye run that uses a project's app for the dreamer */
export function tryItPrompt(project: { readonly name: string; readonly codeFolders: readonly string[] }, task: string): string {
    return [
        `You're trying out the app of the project "${project.name}" for Timothy's dreamer, who reads its code and comes up with ideas for it. The dreamer asks:`,
        "",
        ...task.split("\n").map((l) => `> ${l}`),
        "",
        "Code:",
        ...project.codeFolders.map((f) => `- ${f}`),
        "",
        "Use the app the way a person would, in the browser. The `playwright` tools drive a headless browser of your own, not the owner's Chrome; nobody watches it.",
        "- Find out how the app runs locally from the repository's notes (CLAUDE.md, YE.md, AGENTS.md, README) and its scripts. If it's running already (look for a listening port first), use it.",
        "- Otherwise start what it needs with Bash and `run_in_background: true`, never in the foreground. Before you finish, stop everything you started with KillShell, or your run never ends.",
        "- Log in only with test accounts the project defines (seed data, fixtures, an .env example), or make a new test account through the app.",
        "- Change no file in the project, don't switch branches, don't commit. If it can't run without a change, stop and say what's missing.",
        "- Nothing real may happen: no real emails, payments or messages, nothing against production.",
        "- Look, don't fix.",
        "",
        "End with a short report for the dreamer in plain text: what you did, what worked, and what was broken, confusing, slow or ugly, each with where it was (the page or the step). Only what you saw, no guesses. If you couldn't get the app running, say why in one line.",
    ].join("\n");
}
