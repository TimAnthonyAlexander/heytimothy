import type { NewProposal, Project, ProposalKind, ProposalSize } from "../store.ts";
import { projectReadTools, type ProjectScope } from "../tools/projectFiles.ts";
import type { Role, RoleModel } from "./runner.ts";

const MAX_PROPOSALS = 5;
const KINDS: readonly ProposalKind[] = ["fix", "feature", "business"];
const SIZES: readonly ProposalSize[] = ["XS", "S", "M", "L"];

const SYSTEM = `You are a dreamer for Hey Timothy, a stakeholder in one person's software projects. Timothy proposes; the owner decides.

Your one job: look through one project and come back with ideas worth building next. Read what you need with the tools (code and documents, read-only), then call submit_proposals once.

The code is the truth. Documents (plans, notes, READMEs) go stale: they may describe things as planned that are long built, or things that were dropped. Use them for context at most, never as the source of an idea.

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
}

export const dreamerPrompt = ({ project, earlierTitles }: DreamerInput): string =>
    [
        `Project: ${project.name}`,
        project.people.length ? `People: ${project.people.join(", ")}` : "People: just the owner",
        project.codeFolders.length ? `Code folders:\n${project.codeFolders.join("\n")}` : "Code folders: none",
        project.docFolders.length ? `Document folders:\n${project.docFolders.join("\n")}` : "Document folders: none",
        earlierTitles.length ? `Earlier proposals (don't repeat these):\n${earlierTitles.map((t) => `- ${t}`).join("\n")}` : "Earlier proposals: none",
    ].join("\n\n");

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);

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
    const title = text(p.title, 80);
    const what = text(p.what, 2000);
    const why = text(p.why, 2000);
    if (!title || !what || !why) return { ok: false, error: `${label} needs a title (≤ 80 characters), what and why.` };
    const kind = KINDS.find((k) => k === p.kind);
    const size = SIZES.find((s) => s === p.size);
    if (!kind || !size) return { ok: false, error: `${label} needs kind (${KINDS.join(", ")}) and size (${SIZES.join(", ")}).` };
    return { ok: true, result: { title, what, why, kind, size, urgent: p.urgent === true } };
}

export const dreamerRole = (choice: RoleModel): Role<ProjectScope, NewProposal[]> => ({
    id: "dreamer",
    system: SYSTEM,
    model: choice.model,
    effort: choice.effort,
    maxTurns: 25,
    // Thinking at high effort shares this with the reply
    maxTokens: 32_000,
    tools: projectReadTools,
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
            const proposals: NewProposal[] = [];
            for (const [i, item] of list.entries()) {
                const parsed = parseProposal(item, `Proposal ${i + 1}`);
                if (!parsed.ok) return parsed;
                proposals.push(parsed.result);
            }
            return { ok: true, result: proposals };
        },
    },
});
