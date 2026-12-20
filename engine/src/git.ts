// Git, run as a child process in a repository. Every call is bounded; output is text.

export interface GitResult {
    readonly code: number;
    readonly out: string;
    readonly err: string;
}

export async function git(repo: string, args: readonly string[], timeoutMs = 60_000): Promise<GitResult> {
    const proc = Bun.spawn(["git", ...args], {
        cwd: repo,
        stdout: "pipe",
        stderr: "pipe",
        // Never wait for a password or an editor
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
    });
    const timer = setTimeout(() => proc.kill(), timeoutMs);
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    clearTimeout(timer);
    return { code, out: out.trim(), err: err.trim() };
}

/** Like git(), but a non-zero exit is an error naming the command */
export async function gitOk(repo: string, args: readonly string[]): Promise<string> {
    const r = await git(repo, args);
    if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed in ${repo}: ${r.err || r.out}`);
    return r.out;
}

export const repoRoot = async (folder: string): Promise<string | null> => {
    const r = await git(folder, ["rev-parse", "--show-toplevel"]);
    return r.code === 0 ? r.out : null;
};

export const currentBranch = async (repo: string): Promise<string | null> => {
    const r = await git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    return r.code === 0 ? r.out : null;
};

export const isClean = async (repo: string): Promise<boolean> => (await gitOk(repo, ["status", "--porcelain"])) === "";

/** What every remote branch points at: changed after a build means something was pushed */
export const remoteRefs = async (repo: string): Promise<string> => gitOk(repo, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes"]);

/** Seconds since the repo last changed hands: the newest commit or branch switch */
export const lastActivity = async (repo: string): Promise<number> => {
    const commit = Number((await git(repo, ["log", "-1", "--format=%ct"])).out) || 0;
    const reflog = Number((await git(repo, ["reflog", "-1", "--format=%ct"])).out) || 0;
    return Math.max(commit, reflog);
};

export const slug = (title: string): string =>
    title
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40)
        .replace(/-+$/, "");
