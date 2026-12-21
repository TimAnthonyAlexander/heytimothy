import type { Project, ProjectSummary } from "../store.ts";
import { projectReadTools, type ProjectScope } from "../tools/projectFiles.ts";
import type { Role, RoleModel } from "./runner.ts";

// The summarizer: a short, small run that writes what a project is from the files the harness
// already read for it (its notes for coding agents, READMEs, manifests, the top of its document
// folders), so the chat, the dreamer and the reviser know the project. The owner's notes are
// his words and win over everything.

/** A central file as the harness read it: its start, up to a cap */
export interface CentralFile {
    readonly path: string;
    readonly text: string;
    // Only the start is here
    readonly cut: boolean;
}

/** What the harness read for a summary, and a hash of it */
export interface Gathered {
    readonly files: readonly CentralFile[];
    // The top of each folder, names only
    readonly listings: readonly { readonly folder: string; readonly kind: "code" | "docs"; readonly names: readonly string[] }[];
    readonly hash: string;
}

export interface WrittenSummary {
    readonly summary: string;
    readonly gist: string;
}

const SYSTEM = `You write what a project is, for Hey Timothy, a stakeholder in one person's software projects. Other parts of Timothy (the chat where the owner talks to him, the dreamer that proposes ideas, the reviser) read your summary to know the project before they help the owner decide. Keep it true and useful.

The harness has already read the project's central files for you: its notes for coding agents (CLAUDE.md, YE.md, AGENTS.md), READMEs, package manifests, and the top of its document folders. They are in the message. Usually that's enough: write the summary right away. Only if something central is plainly missing (no README, a stack you can't tell) look with the tools, a call or two at most.

The owner's notes, when there are any, are his own words about the project. They are ground truth: they win over the files and over anything you'd conclude. Never contradict them; where the files disagree, the notes are right.

The summary: plain prose, 150 to 400 words, in a few short paragraphs. No headings, no lists, no Markdown. Cover:
- what it is and who it's for
- the stack (languages, frameworks, platforms, notable services)
- how it makes money, if the files say so; otherwise leave it out, don't guess
- what state it's in (live with users, in development, early, dormant), as far as the files show
- anything notable: people involved, unusual constraints, how it's organized
Documents go stale: plans may describe things long built or long dropped. Prefer what the agent notes and manifests say. No marketing tone, no praise, no filler: write like a colleague briefing another. Don't invent users, numbers or plans.

The gist: one plain sentence of at most 140 characters saying what it is, like "A language-learning app for iOS and the web, with spaced repetition and a subscription."

Then call submit_summary once.`;

const fence = (f: CentralFile) => `--- ${f.path}${f.cut ? " (only its start)" : ""} ---\n${f.text.trimEnd()}`;

export const summarizerPrompt = (project: Project, ownerNotes: string, g: Gathered): string =>
    [
        `Project: ${project.name}`,
        project.people.length ? `People: ${project.people.join(", ")}` : "People: just the owner",
        project.codeFolders.length ? `Code folders:\n${project.codeFolders.join("\n")}` : "Code folders: none",
        project.docFolders.length ? `Document folders:\n${project.docFolders.join("\n")}` : "Document folders: none",
        ownerNotes.trim() ? `The owner's notes (his words; they are true and win):\n${ownerNotes.trim()}` : "The owner's notes: none",
        ...g.listings.map((l) => `Top of ${l.folder} (${l.kind === "code" ? "code" : "documents"}):\n${l.names.length ? l.names.join("\n") : "(empty)"}`),
        g.files.length ? `The central files:\n\n${g.files.map(fence).join("\n\n")}` : "No central files were found (no agent notes, README or manifest).",
    ].join("\n\n");

const GIST_MAX = 200;
const SUMMARY_MAX = 6000;
const TOOLS = new Set(["list_folders", "list_dir", "read_file"]);

export const summarizerRole = (choice: RoleModel): Role<ProjectScope, WrittenSummary> => ({
    id: "summarizer",
    purpose: "summary",
    system: SYSTEM,
    model: choice.model,
    effort: choice.effort,
    maxTurns: 4,
    maxTokens: 8000,
    tools: projectReadTools.filter((t) => TOOLS.has(t.name)),
    finish: {
        name: "submit_summary",
        description: "Hand in the summary and its gist. This ends your run.",
        inputSchema: {
            type: "object",
            properties: {
                gist: { type: "string", description: "One plain sentence, at most 140 characters" },
                summary: { type: "string", description: "150 to 400 words of plain prose in short paragraphs, no Markdown" },
            },
            required: ["gist", "summary"],
        },
        parse(input) {
            const gist = typeof input.gist === "string" ? input.gist.trim() : "";
            const summary = typeof input.summary === "string" ? input.summary.trim() : "";
            const problems = [
                !gist && "gist is missing",
                gist.length > GIST_MAX && `gist is ${gist.length} characters (keep it under 140)`,
                !summary && "summary is missing",
                summary.length > SUMMARY_MAX && `summary is ${summary.length} characters (keep it to 400 words)`,
            ].filter((x): x is string => !!x);
            if (problems.length) return { ok: false, error: `${problems.join("; ")}.` };
            return { ok: true, result: { gist, summary } };
        },
    },
});

/** The summary and the owner's notes, as the dreamer and the reviser get them */
export const aboutProject = (s: ProjectSummary | null | undefined): string[] => [
    ...(s?.ownerNotes.trim() ? [`The owner's notes about the project (his own words; they are true and win over anything else here):\n${s.ownerNotes.trim()}`] : []),
    ...(s?.summary ? [`What the project is (a summary written from its notes, README and manifest; it may be a little out of date):\n${s.summary}`] : []),
];
