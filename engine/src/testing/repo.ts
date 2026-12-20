import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";

/** A repo on main with one commit, pushed to a bare remote */
export async function makeRepo(): Promise<string> {
    // The real path: git reports /private/var on macOS, not the /var symlink
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "heytimothy-build-")));
    const repo = join(dir, "repo");
    await $`git init -q --bare ${join(dir, "remote.git")} && git init -q -b main ${repo}`.quiet();
    await $`git config user.email t@t && git config user.name T && git config commit.gpgsign false`.cwd(repo).quiet();
    writeFileSync(join(repo, "app.ts"), "export const a = 1;\n");
    await $`git add -A && git commit -qm init && git remote add origin ${join(dir, "remote.git")} && git push -q origin main`.cwd(repo).quiet();
    return repo;
}

export const sh = (cwd: string, cmd: string) => $`sh -c ${cmd}`.cwd(cwd).quiet();

/** What a well-behaved Ye does in one repo */
export const branchCommitReturn = (repo: string, branch: string, file = "wish.ts") =>
    sh(repo, `git switch -qc ${branch} && echo 'export const w = 1;' > ${file} && git add -A && git commit -qm work && git switch -q main`);
