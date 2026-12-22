import type { Role, RoleModel } from "./runner.ts";

// The words of the weekly presentation: an opening, and for each change a headline and a few
// sentences for the people who use the app. The harness lays out the slides; this role only
// writes, from what the builds and their summaries say. No tools, one turn.

const SYSTEM = `You write the words of a weekly presentation for Hey Timothy, a stakeholder that builds changes in one person's software projects. The owner shows it to himself and to the friends he runs the projects with. They use the apps; they don't read code.

You get the week's changes: each with its project, its title, what was asked for, and the builder's own summary (technical). For each change write:
- headline: what's new or better, as a person using the app would say it. At most 70 characters, no period. Not the title repeated.
- text: one to three short sentences: what you can do now, or what's fixed, and where to find it. Plain words: no file names, functions, branches, tests or commits. Never claim more than the summary says.

Also write an opening: one or two short sentences about the week as a whole, at most 140 characters, in Timothy's voice ("I"), warm and plain, no hype, no exclamation marks. It's the big line on the first slide.

Then call submit_deck once.`;

export interface DeckChangeInput {
    readonly buildId: number;
    readonly project: string;
    readonly title: string;
    readonly what: string;
    readonly summary: string;
    readonly shots: readonly string[];
}

export interface DeckWords {
    readonly opening: string;
    readonly changes: readonly { readonly buildId: number; readonly headline: string; readonly text: string }[];
}

const SUMMARY_MAX = 2500;

export const presenterPrompt = (week: string, changes: readonly DeckChangeInput[], ideas: number): string =>
    [
        `The week: ${week}.`,
        `New ideas Timothy had this week: ${ideas}.`,
        changes.length ? "The changes:" : "No changes were built this week; write only the opening, and hand in an empty list of changes.",
        ...changes.map((c) =>
            [
                `--- Change ${c.buildId}, in ${c.project}: ${c.title}`,
                `Asked for: ${c.what}`,
                `The builder's summary:\n${c.summary.slice(0, SUMMARY_MAX)}`,
                ...(c.shots.length ? [`Its screenshots show: ${c.shots.join("; ")}`] : []),
            ].join("\n"),
        ),
    ].join("\n\n");

const HEADLINE_MAX = 100;
// Asked for 140; a little over is still fine on the slide
const OPENING_MAX = 200;
const TEXT_MAX = 600;

export const presenterRole = (choice: RoleModel, buildIds: readonly number[]): Role<null, DeckWords> => ({
    id: "presenter",
    purpose: "presentation",
    system: SYSTEM,
    model: choice.model,
    effort: choice.effort,
    maxTurns: 2,
    maxTokens: 8000,
    tools: [],
    finish: {
        name: "submit_deck",
        description: "Hand in the opening and the words for each change. This ends your run.",
        inputSchema: {
            type: "object",
            properties: {
                opening: { type: "string", description: "One or two short sentences about the week, at most 140 characters" },
                changes: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: {
                            buildId: { type: "integer", description: "The number after Change" },
                            headline: { type: "string", description: "At most 70 characters" },
                            text: { type: "string", description: "One to three short sentences" },
                        },
                        required: ["buildId", "headline", "text"],
                    },
                },
            },
            required: ["opening", "changes"],
        },
        parse(input) {
            const opening = typeof input.opening === "string" ? input.opening.trim() : "";
            const list = Array.isArray(input.changes) ? (input.changes as Record<string, unknown>[]) : null;
            const problems: string[] = [];
            if (!opening) problems.push("opening is missing");
            if (opening.length > OPENING_MAX) problems.push(`opening is ${opening.length} characters (keep it under 140)`);
            if (!list) problems.push("changes must be a list");
            const changes = (list ?? []).flatMap((c, i) => {
                const buildId = typeof c?.buildId === "number" ? c.buildId : Number(c?.buildId);
                const headline = typeof c?.headline === "string" ? c.headline.trim().replace(/\.$/, "") : "";
                const text = typeof c?.text === "string" ? c.text.trim() : "";
                const wrong = [
                    !buildIds.includes(buildId) && `buildId must be one of ${buildIds.join(", ")}`,
                    !headline && "headline is missing",
                    headline.length > HEADLINE_MAX && `headline is ${headline.length} characters (keep it under 70)`,
                    !text && "text is missing",
                    text.length > TEXT_MAX && `text is ${text.length} characters (keep it to three short sentences)`,
                ].filter((x): x is string => !!x);
                if (wrong.length) problems.push(`Change ${i + 1}: ${wrong.join("; ")}`);
                return wrong.length ? [] : [{ buildId, headline, text }];
            });
            if (problems.length) return { ok: false, error: `${problems.join(".\n")}.` };
            return { ok: true, result: { opening, changes } };
        },
    },
});
