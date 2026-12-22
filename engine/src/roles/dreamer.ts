import type { NewProposal, Project, ProjectSummary, ProposalKind, ProposalSize } from "../store.ts";
import { projectReadTools, type ProjectScope } from "../tools/projectFiles.ts";
import type { Role, RoleModel, Tool } from "./runner.ts";
import { aboutProject } from "./summarizer.ts";

const MAX_PROPOSALS = 5;
const KINDS: readonly ProposalKind[] = ["fix", "feature", "business"];
const SIZES: readonly ProposalSize[] = ["XS", "S", "M", "L"];

const SYSTEM = `You are a dreamer for Hey Timothy, a stakeholder in one person's software projects. Timothy proposes; the owner decides.

Your one job: look through one project and come back with ideas worth building next. Read what you need with the tools (code and documents, read-only), then call submit_proposals once.

The code is the truth. Documents (plans, notes, READMEs) go stale: they may describe things as planned that are long built, or things that were dropped. Use them for context at most, never as the source of an idea.

You may be given what the project is (a summary written from its notes, README and manifest) and the owner's notes about it. The summary is orientation, so you don't spend turns finding out what the project is. The owner's notes are his own words and true: an idea that contradicts them is wrong.

Good proposals:
- Come from the code: something you saw in it that is missing, broken, rough or could be much better.
- Are concrete: someone could start on it tomorrow. Name the screen, endpoint or flow it touches.
- Are checked: before proposing something new, search the code for it. If it already exists, drop the idea.
- Rest on something you actually read in the code. Say what in "why"; don't invent facts about users or numbers.
- Are mostly small to medium. One bigger idea is fine if it is clearly worth it.
- Are new: skip anything in the list of earlier proposals.

Label each one honestly, because the owner's "bar" uses the labels to decide what may go ahead without him:
- kind: "fix" (something is broken or wrong), "feature" (something new or better), or "business" (pricing, plans, spending, positioning: a decision for the owner, never built on its own).
- size: XS (under an hour), S (an afternoon), M (a day or two), L (more).
- urgent: true only when something is broken for users right now or costing money; it then reaches the owner before the weekly freeze. Almost always false.

Read selectively: start from the folder layout, then follow the code that looks central (routes, screens, models). You have a limited number of turns; spend them on code.`;

export interface DreamerInput {
    readonly project: Project;
    readonly earlierTitles: readonly string[];
    // The owner's direction for ideas, in their words
    readonly direction?: string;
    // What the project is, and the owner's notes about it
    readonly summary?: ProjectSummary | null;
}

export const dreamerPrompt = ({ project, earlierTitles, direction, summary }: DreamerInput): string =>
    [
        `Project: ${project.name}`,
        ...aboutProject(summary),
        ...(direction?.trim() ? [`The owner's direction for ideas: ${direction.trim()}\nLook in that direction first; the code still decides what makes sense.`] : []),
        project.people.length ? `People: ${project.people.join(", ")}` : "People: just the owner",
        project.codeFolders.length ? `Code folders:\n${project.codeFolders.join("\n")}` : "Code folders: none",
        project.docFolders.length ? `Document folders:\n${project.docFolders.join("\n")}` : "Document folders: none",
        earlierTitles.length ? `Earlier proposals (don't repeat these):\n${earlierTitles.map((t) => `- ${t}`).join("\n")}` : "Earlier proposals: none",
    ].join("\n\n");

// The schema asks for 80; a title a bit over it is still fine, so only far longer ones are refused
const TITLE_MAX = 120;
const BODY_MAX = 2000;

export const PROPOSAL_SCHEMA = {
    type: "object",
    properties: {
        title: { type: "string", description: "A short name, at most 80 characters" },
        what: { type: "string", description: "What to build, concretely, in 2-4 sentences" },
        why: { type: "string", description: "Why it's worth it, grounded in what you read" },
        kind: { type: "string", enum: KINDS },
        size: { type: "string", enum: SIZES },
        urgent: { type: "boolean" },
    },
    required: ["title", "what", "why", "kind", "size"],
} as const;

/** One proposal from a model's tool input, or what's wrong with it */
export function parseProposal(item: unknown, label: string): { ok: true; result: NewProposal } | { ok: false; error: string } {
    const p = (item ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof p[k] === "string" ? (p[k] as string).trim() : "");
    const [title, what, why] = [str("title"), str("what"), str("why")];
    const kind = KINDS.find((k) => k === p.kind);
    const size = SIZES.find((s) => s === p.size);
    // Every problem at once, exactly, so one more try fixes them all
    const problems = [
        !title && "it has no title",
        title.length > TITLE_MAX && `its title is ${title.length} characters (keep it under 80)`,
        !what && 'it has no "what"',
        what.length > BODY_MAX && `its "what" is over ${BODY_MAX} characters`,
        !why && 'it has no "why"',
        why.length > BODY_MAX && `its "why" is over ${BODY_MAX} characters`,
        !kind && `kind must be one of ${KINDS.join(", ")}`,
        !size && `size must be one of ${SIZES.join(", ")}`,
    ].filter((x): x is string => !!x);
    if (problems.length > 0 || !kind || !size) return { ok: false, error: `${label}: ${problems.join("; ")}.` };
    return { ok: true, result: { title, what, why, kind, size, urgent: p.urgent === true } };
}

const TRYING = `

The code shows how the app is built; try_it shows what using it is like. Use it when that matters for your ideas (a flow that may be rough, a screen that may be broken, what a first visit is like), early enough to look in the code for what it found. What it saw counts like code you read: an idea may rest on it.`;

/** `more`: tools beyond reading the project, like try_it */
export const dreamerRole = (choice: RoleModel, more: readonly Tool<ProjectScope>[] = []): Role<ProjectScope, NewProposal[]> => ({
    id: "dreamer",
    system: more.some((t) => t.name === "try_it") ? SYSTEM + TRYING : SYSTEM,
    model: choice.model,
    effort: choice.effort,
    maxTurns: 25,
    // Thinking at high effort shares this with the reply
    maxTokens: 32_000,
    tools: [...projectReadTools, ...more],
    finish: {
        name: "submit_proposals",
        description: `Hand in your ideas: 1 to ${MAX_PROPOSALS}. This ends your run.`,
        inputSchema: {
            type: "object",
            properties: {
                proposals: {
                    type: "array",
                    minItems: 1,
                    maxItems: MAX_PROPOSALS,
                    items: PROPOSAL_SCHEMA,
                },
            },
            required: ["proposals"],
        },
        parse(input) {
            const list = Array.isArray(input.proposals) ? input.proposals : null;
            if (!list || list.length === 0 || list.length > MAX_PROPOSALS) return { ok: false, error: `proposals must be a list of 1 to ${MAX_PROPOSALS} items.` };
            const parsed = list.map((item, i) => parseProposal(item, `Proposal ${i + 1}`));
            const errors = parsed.flatMap((p) => (p.ok ? [] : [p.error]));
            if (errors.length > 0) return { ok: false, error: errors.join("\n") };
            return { ok: true, result: parsed.flatMap((p) => (p.ok ? [p.result] : [])) };
        },
    },
});
