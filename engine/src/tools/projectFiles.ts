import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, resolve, sep } from "node:path";
import type { Tool } from "../roles/runner.ts";

// Read-only tools over a project's folders. Everything outside them is refused, a
// symlink pointing out included, and so are files that usually hold secrets: what a
// tool returns is sent to the model.

export interface ProjectScope {
    readonly codeFolders: readonly string[];
    readonly docFolders: readonly string[];
}

export const SKIPPED_DIRS = new Set([".git", "node_modules", "vendor", "dist", "build", "target", ".next", ".cache", "coverage", "Pods", "DerivedData", ".venv", "__pycache__"]);
export const SECRET_NAME = /^(\.env(\..*)?|.*\.(pem|key|p12|p8|keystore|jks)|id_(rsa|ed25519|ecdsa).*|credentials(\.json)?|\.npmrc|\.netrc)$/i;

const MAX_LIST = 300;
const MAX_LINES = 400;
const MAX_CHARS = 60_000;
const MAX_HITS = 100;

const roots = (scope: ProjectScope) => [...scope.codeFolders, ...scope.docFolders];

/** The real path of `given` if it lies inside one of the project's folders; throws otherwise */
export async function insideProject(scope: ProjectScope, given: string): Promise<string> {
    const all = roots(scope);
    if (all.length === 0) throw new Error("This project has no folders.");
    const target = isAbsolute(given) ? given : resolve(all[0]!, given);
    let real: string;
    try {
        real = await realpath(target);
    } catch {
        throw new Error(`${given} does not exist.`);
    }
    for (const root of all) {
        const realRoot = await realpath(root).catch(() => null);
        if (realRoot && (real === realRoot || real.startsWith(realRoot + sep))) return real;
    }
    throw new Error(`${given} is outside this project's folders.`);
}

const str = (v: unknown, name: string): string => {
    if (typeof v !== "string" || !v) throw new Error(`${name} is required.`);
    return v;
};

const listFolders: Tool<ProjectScope> = {
    name: "list_folders",
    description: "The project's folders: code folders and document folders.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
    run: async (_input, scope) =>
        [
            scope.codeFolders.length ? `Code:\n${scope.codeFolders.join("\n")}` : "Code: none",
            scope.docFolders.length ? `Documents:\n${scope.docFolders.join("\n")}` : "Documents: none",
        ].join("\n\n"),
};

const listDir: Tool<ProjectScope> = {
    name: "list_dir",
    description: "List a directory inside the project, folders first and marked with a trailing /. Dependency and build folders are left out.",
    inputSchema: { type: "object", properties: { path: { type: "string", description: "Absolute path, or relative to the first folder" } }, required: ["path"] },
    readOnly: true,
    async run(input, scope) {
        const dir = await insideProject(scope, str(input.path, "path"));
        const entries = await readdir(dir, { withFileTypes: true });
        const dirs = entries.filter((e) => e.isDirectory() && !SKIPPED_DIRS.has(e.name)).map((e) => `${e.name}/`);
        const files = entries.filter((e) => e.isFile() && !SECRET_NAME.test(e.name)).map((e) => e.name);
        const all = [...dirs.sort(), ...files.sort()];
        const shown = all.slice(0, MAX_LIST);
        return [`${dir}:`, ...shown, ...(all.length > MAX_LIST ? [`… ${all.length - MAX_LIST} more`] : [])].join("\n");
    },
};

const readTextFile: Tool<ProjectScope> = {
    name: "read_file",
    description: `Read a text file inside the project, ${MAX_LINES} lines at a time, numbered. Pass offset (a 1-based line) for later parts.`,
    inputSchema: {
        type: "object",
        properties: { path: { type: "string" }, offset: { type: "integer", minimum: 1 } },
        required: ["path"],
    },
    readOnly: true,
    async run(input, scope) {
        const file = await insideProject(scope, str(input.path, "path"));
        if (SECRET_NAME.test(basename(file))) throw new Error(`${basename(file)} may hold secrets and is not read.`);
        if (!(await lstat(file)).isFile()) throw new Error(`${input.path} is not a file.`);
        const bytes = await readFile(file);
        if (bytes.includes(0)) throw new Error(`${input.path} is a binary file.`);
        const lines = bytes.toString("utf8").split("\n");
        const offset = typeof input.offset === "number" && input.offset > 1 ? Math.floor(input.offset) : 1;
        if (offset > lines.length) throw new Error(`${input.path} has only ${lines.length} lines.`);
        let out = "";
        let end = offset - 1;
        for (; end < Math.min(lines.length, offset - 1 + MAX_LINES); end++) {
            const line = `${end + 1}\t${lines[end]}\n`;
            if (out.length + line.length > MAX_CHARS) break;
            out += line;
        }
        const more = end < lines.length ? `… lines ${end + 1}-${lines.length} not shown (offset: ${end + 1})` : "";
        return `${file} (${lines.length} lines)\n${out}${more}`;
    },
};

const search: Tool<ProjectScope> = {
    name: "search",
    description: "Search the project's files for a regular expression (ripgrep). Returns matching lines as path:line:text.",
    inputSchema: {
        type: "object",
        properties: {
            pattern: { type: "string" },
            path: { type: "string", description: "Limit to this folder or file; default all of the project's folders" },
        },
        required: ["pattern"],
    },
    readOnly: true,
    async run(input, scope) {
        const rg = Bun.which("rg");
        if (!rg) throw new Error("Search needs ripgrep (rg), which is not installed.");
        const where = typeof input.path === "string" && input.path ? [await insideProject(scope, input.path)] : roots(scope);
        const globs = [...SKIPPED_DIRS].flatMap((d) => ["--glob", `!${d}/`]).concat(["--glob", "!.env*", "--glob", "!*.pem", "--glob", "!*.key"]);
        const proc = Bun.spawn([rg, "--line-number", "--no-heading", "--color=never", "--max-columns=300", "--max-count=20", ...globs, "-e", str(input.pattern, "pattern"), ...where], {
            stdout: "pipe",
            stderr: "pipe",
        });
        const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
        if (code === 1) return "No matches.";
        if (code !== 0) throw new Error(err.trim().split("\n")[0] || `rg failed (${code})`);
        const lines = out.trimEnd().split("\n");
        return [...lines.slice(0, MAX_HITS), ...(lines.length > MAX_HITS ? [`… ${lines.length - MAX_HITS} more matches; narrow the pattern or path`] : [])].join("\n");
    },
};

export const projectReadTools: readonly Tool<ProjectScope>[] = [listFolders, listDir, readTextFile, search];
