import { dreamerPrompt, dreamerRole } from "./roles/dreamer.ts";
import { runRole } from "./roles/runner.ts";
import type { SettingsService } from "./settings.ts";
import type { DreamRun, Store } from "./store.ts";
import { endTrail, pushStep, stepFor, trailKey } from "./trail.ts";

export class DreamError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "no_folders" | "already_dreaming" | "off",
    ) {
        super(message);
    }
}

// A dream you stopped by switching its project off
export const STOPPED_OFF = "Stopped: you switched the project off.";

const running = new Map<number, { readonly done: Promise<void>; readonly abort: AbortController }>();

/** Starts a dream for one project and returns at once; the run finishes in the background. `auto`: Timothy started it on his own */
export function startDream(projectId: number, deps: { readonly store: Store; readonly config: SettingsService }, auto = false): DreamRun {
    const project = deps.store.getProject(projectId);
    if (!project) throw new DreamError("No such project.", "not_found");
    if (project.off) throw new DreamError(`${project.name} is switched off. Turn it on to let Timothy dream about it.`, "off");
    if (project.codeFolders.length + project.docFolders.length === 0) throw new DreamError("Add a code or document folder first.", "no_folders");
    if (running.has(projectId)) throw new DreamError("Timothy is already dreaming about this project.", "already_dreaming");

    const run = deps.store.startDreamRun(projectId, auto);
    const earlierTitles = deps.store.proposals(projectId).map((p) => p.title);
    // The project's own settings win over the central ones
    const settings = deps.config.effective(projectId);
    const trail = trailKey("dream", run.id);
    const folders = { code: project.codeFolders, docs: project.docFolders };
    const abort = new AbortController();
    const done = runRole(dreamerRole(settings.models.dreamer), dreamerPrompt({ project, earlierTitles, direction: settings.dream.direction, summary: deps.store.projectSummary(projectId) }), project, {
        baseUrl: settings.dario.baseUrl,
        store: deps.store,
        signal: abort.signal,
        projectId,
        auto,
        onTool: (name, input) => pushStep(trail, stepFor(name, input, folders)),
    })
        .then((out) =>
            deps.store.finishDreamRun(run.id, {
                ok: out.result !== null,
                error: abort.signal.aborted && out.result === null ? STOPPED_OFF : out.error,
                turns: out.turns,
                inputTokens: out.usage.inputTokens + out.usage.cacheReadTokens + out.usage.cacheWriteTokens,
                outputTokens: out.usage.outputTokens,
                proposals: out.result ?? [],
                transcript: out.transcript,
            }),
        )
        .catch((e: Error) => deps.store.finishDreamRun(run.id, { ok: false, error: abort.signal.aborted ? STOPPED_OFF : e.message, turns: 0, inputTokens: 0, outputTokens: 0, proposals: [] }))
        .finally(() => {
            endTrail(trail);
            running.delete(projectId);
        });
    running.set(projectId, { done, abort });
    return run;
}

/** Stops a running dream about the project at once (its project was switched off) */
export function stopDream(projectId: number): void {
    running.get(projectId)?.abort.abort();
}

/** For tests: wait until a project's dream is done */
export const dreamSettled = (projectId: number): Promise<void> => running.get(projectId)?.done ?? Promise.resolve();
