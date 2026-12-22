// The dreamer's one way to see the app: it hands a short task to Ye, which starts the app,
// uses it in Timothy's own headless browser and reports what it saw. Each try is a whole Ye
// run, so a dream gets only a few (dream.tryIts).
import { tryItPrompt } from "../browse.ts";
import { currentBranch, git, repoRoot } from "../git.ts";
import type { Tool } from "../roles/runner.ts";
import type { Settings } from "../settings.ts";
import type { Project, Store } from "../store.ts";
import { maskSecrets } from "../trail.ts";
import type { YeRunner } from "../ye.ts";
import type { ProjectScope } from "./projectFiles.ts";

const TRY_MS = 20 * 60_000;
const MAX_REPORT = 8000;

export interface TryItDeps {
    readonly runYe: YeRunner;
    readonly store: Store;
    readonly settings: Settings;
    readonly project: Project;
    readonly auto: boolean;
    readonly signal?: AbortSignal;
    // Each tool Ye starts, for the dream's trail
    readonly onTool?: (name: string, args: unknown) => void;
}

/** What each repo looks like: its branch and its uncommitted changes */
async function repoState(folders: readonly string[]): Promise<Map<string, string>> {
    const repos = [...new Set((await Promise.all(folders.map(repoRoot))).filter((r): r is string => r !== null))];
    const state = new Map<string, string>();
    for (const repo of repos) state.set(repo, `${await currentBranch(repo)}\n${(await git(repo, ["status", "--porcelain"])).out}`);
    return state;
}

export const tryItDescription = (tries: number) =>
    `Have someone use the project's app in a real browser and tell you what they saw: start it, click through what you name, report what's broken, confusing, slow or ugly. Use it when seeing the app would change your ideas (a flow, a screen, a first visit), not for what the code already tells you. Slow (minutes) and costly: at most ${tries === 1 ? "once" : `${tries} times`} in this run.`;

export function tryItTool(deps: TryItDeps, tries: number): Tool<ProjectScope> {
    let used = 0;
    return {
        name: "try_it",
        description: tryItDescription(tries),
        inputSchema: {
            type: "object",
            properties: { task: { type: "string", description: 'What to do and look at, in a sentence or two, like "Sign up as a new user and finish the first lesson; how clear is each step?"' } },
            required: ["task"],
        },
        readOnly: true,
        async run(input) {
            const task = typeof input.task === "string" ? input.task.trim() : "";
            if (!task) throw new Error("task is required.");
            if (used >= tries) throw new Error(`You've used your ${tries === 1 ? "try" : `${tries} tries`}. Go on with what you have.`);
            const { project, settings, store } = deps;
            if (project.codeFolders.length === 0) throw new Error("This project has no code to run.");
            if (store.runningBuild()?.projectId === project.id) throw new Error("Timothy is building in this project right now, so its app can't be tried. Go on with the code.");
            used++;

            const before = await repoState(project.codeFolders);
            const { model, effort } = settings.models.tester;
            const started = performance.now();
            const out = await deps.runYe({
                cwd: project.codeFolders[0]!,
                prompt: tryItPrompt(project, task),
                model,
                effort,
                darioBaseUrl: settings.dario.baseUrl,
                timeoutMs: TRY_MS,
                signal: deps.signal,
                onTool: deps.onTool,
            });
            store.recordLlmCall({
                purpose: "try_it",
                model,
                inputTokens: out.inputTokens - (out.cacheReadTokens ?? 0),
                outputTokens: out.outputTokens,
                cacheReadTokens: out.cacheReadTokens ?? 0,
                cacheWriteTokens: 0,
                durationMs: Math.round(performance.now() - started),
                ok: out.ok,
                projectId: project.id,
                auto: deps.auto,
            });
            if (deps.signal?.aborted) throw new Error("Stopped.");

            const after = await repoState(project.codeFolders);
            const touched = [...before].filter(([repo, s]) => after.get(repo) !== s).map(([repo]) => repo);
            const note = touched.length ? `\n\n(The tester left ${touched.join(" and ")} changed: another branch or uncommitted files. Don't count that as a finding.)` : "";
            if (!out.ok) return maskSecrets(`The try didn't work: ${out.error ?? "Ye stopped without a report."}${out.result ? `\n\n${out.result}` : ""}${note}`).slice(0, MAX_REPORT);
            return maskSecrets(`${out.result.trim() || "The tester came back without a report."}${note}`).slice(0, MAX_REPORT);
        },
    };
}
