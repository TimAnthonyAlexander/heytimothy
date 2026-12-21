import type { SettingsService } from "../settings.ts";
import type { NewProposal, Project, ProjectSummary, Proposal, Store } from "../store.ts";
import { projectReadTools, type ProjectScope } from "../tools/projectFiles.ts";
import { parseProposal, PROPOSAL_SCHEMA } from "./dreamer.ts";
import { runRole, type Role, type RoleModel } from "./runner.ts";
import { aboutProject } from "./summarizer.ts";

const SYSTEM = `You rework one proposal for Hey Timothy, a stakeholder in one person's software projects. The owner liked the idea but wants something changed, and told you what.

The owner's feedback wins over the proposal and over anything you'd prefer. Change what it asks for and keep the rest. If the feedback needs facts from the project, look in the code with the tools (read-only); the code is the truth, documents go stale.

Then call submit_proposal once with the whole reworked proposal. Fix the labels too if the change affects them (kind, size).`;

export const reviserPrompt = (project: Project, proposal: Proposal, feedback: string, summary?: ProjectSummary | null): string =>
    [
        `Project: ${project.name}`,
        ...aboutProject(summary),
        project.codeFolders.length ? `Code folders:\n${project.codeFolders.join("\n")}` : "Code folders: none",
        project.docFolders.length ? `Document folders:\n${project.docFolders.join("\n")}` : "Document folders: none",
        `The proposal:\n${JSON.stringify({ title: proposal.title, what: proposal.what, why: proposal.why, kind: proposal.kind, size: proposal.size, urgent: proposal.urgent }, null, 2)}`,
        `The owner's feedback:\n${feedback}`,
    ].join("\n\n");

export const reviserRole = (choice: RoleModel): Role<ProjectScope, NewProposal> => ({
    id: "reviser",
    system: SYSTEM,
    model: choice.model,
    effort: choice.effort,
    maxTurns: 12,
    maxTokens: 32_000,
    tools: projectReadTools,
    finish: {
        name: "submit_proposal",
        description: "Hand in the reworked proposal. This ends your run.",
        inputSchema: PROPOSAL_SCHEMA,
        parse: (input) => parseProposal(input, "The proposal"),
    },
});

/** The owner's feedback goes to a reviser, which rewrites the proposal itself; the reworked proposal, or why there's none */
export async function rework(
    proposal: Proposal,
    feedback: string,
    deps: { readonly store: Store; readonly config: SettingsService; readonly signal?: AbortSignal },
): Promise<{ proposal: Proposal } | { error: string }> {
    const project = deps.store.getProject(proposal.projectId)!;
    const settings = deps.config.effective(project.id);
    const out = await runRole(reviserRole(settings.models.dreamer), reviserPrompt(project, proposal, feedback, deps.store.projectSummary(project.id)), project, {
        baseUrl: settings.dario.baseUrl,
        store: deps.store,
        signal: deps.signal,
        projectId: project.id,
    });
    if (!out.result) return { error: out.error ?? "No reworked proposal came back." };
    return { proposal: deps.store.reviseProposal(proposal.id, out.result)! };
}
