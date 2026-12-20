import type { NewProposal, Project } from "../store.ts";
import { projectReadTools, type ProjectScope } from "../tools/projectFiles.ts";
import type { Role, RoleModel } from "./runner.ts";

const MAX_PROPOSALS = 5;

const SYSTEM = `You are a dreamer for Hey Timothy, a stakeholder in one person's software projects. Timothy proposes; the owner decides.

Your one job: look through one project and come back with ideas worth building next. Read what you need with the tools (code and documents, read-only), then call submit_proposals once.

Good proposals:
- Are concrete: someone could start on it tomorrow. Name the screen, endpoint or flow it touches.
- Rest on something you actually read. Say what in "why"; don't invent facts about users or numbers.
- Are mostly small to medium. One bigger idea is fine if it is clearly worth it.
- Are new: skip anything in the list of earlier proposals.

Read selectively: start from the folder layout, README or notes files, then follow what looks central. You have a limited number of turns.`;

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
                    items: {
                        type: "object",
                        properties: {
                            title: { type: "string", description: "A short name, at most 80 characters" },
                            what: { type: "string", description: "What to build, concretely, in 2-4 sentences" },
                            why: { type: "string", description: "Why it's worth it, grounded in what you read" },
                        },
                        required: ["title", "what", "why"],
                    },
                },
            },
            required: ["proposals"],
        },
        parse(input) {
            const list = Array.isArray(input.proposals) ? input.proposals : null;
            if (!list || list.length === 0 || list.length > MAX_PROPOSALS) return { ok: false, error: `proposals must be a list of 1 to ${MAX_PROPOSALS} items.` };
            const proposals: NewProposal[] = [];
            for (const [i, item] of list.entries()) {
                const p = (item ?? {}) as Record<string, unknown>;
                const title = text(p.title, 80);
                const what = text(p.what, 2000);
                const why = text(p.why, 2000);
                if (!title || !what || !why) return { ok: false, error: `Proposal ${i + 1} needs a title (≤ 80 characters), what and why.` };
                proposals.push({ title, what, why });
            }
            return { ok: true, result: proposals };
        },
    },
});
