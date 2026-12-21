// When you work, from git: per project, your commits of the last 90 days by weekday and hour,
// your last commit and how quiet it's been, and the hours you usually commit overall.
// Computed here; Talk's model gets the compact result and proposes from it.
import { git, repoRoot } from "./git.ts";
import type { Project, Store } from "./store.ts";

const DAY = 86_400_000;
export const HABIT_DAYS = 90;
// The usual hours hold this share of the commits
const USUAL_SHARE = 0.85;
// Fewer commits than this say nothing about hours
const ENOUGH = 5;

export interface Hours {
    readonly from: number;
    // Exclusive; 0 after 23 means midnight
    readonly to: number;
}

export interface ProjectHabits {
    readonly projectId: number;
    readonly name: string;
    readonly repos: number;
    readonly commits: number;
    // Commits per weekday, Monday first
    readonly byWeekday: readonly number[];
    // Commits per hour of the day, 0 to 23, local time
    readonly byHour: readonly number[];
    readonly usualHours: Hours | null;
    readonly lastCommitAt: string | null;
    // Whole days since the last commit
    readonly quietDays: number | null;
}

export interface Habits {
    readonly since: string;
    // Only your commits (by your git email), or everyone's when no email is set
    readonly yoursOnly: boolean;
    readonly commits: number;
    readonly byWeekday: readonly number[];
    readonly byHour: readonly number[];
    readonly usualHours: Hours | null;
    // The rest of the day: when you rarely commit
    readonly quietHours: Hours | null;
    readonly projects: readonly ProjectHabits[];
}

/** The shortest run of hours (around midnight too) holding `share` of the commits; the busiest of those */
export function usualHours(byHour: readonly number[], share = USUAL_SHARE): Hours | null {
    const total = byHour.reduce((a, b) => a + b, 0);
    if (total < ENOUGH) return null;
    for (let len = 1; len <= 24; len++) {
        let best: { from: number; sum: number } | null = null;
        for (let from = 0; from < 24; from++) {
            let sum = 0;
            for (let i = 0; i < len; i++) sum += byHour[(from + i) % 24]!;
            if (sum >= total * share && (!best || sum > best.sum)) best = { from, sum };
        }
        if (best) return { from: best.from, to: (best.from + len) % 24 };
    }
    return null;
}

/** Commit times (seconds) as weekday and hour buckets, local time; Monday first */
export function buckets(times: readonly number[]): { byWeekday: number[]; byHour: number[] } {
    const byWeekday = new Array<number>(7).fill(0);
    const byHour = new Array<number>(24).fill(0);
    for (const t of times) {
        const d = new Date(t * 1000);
        byWeekday[(d.getDay() + 6) % 7]!++;
        byHour[d.getHours()]!++;
    }
    return { byWeekday, byHour };
}

interface RepoCommits {
    readonly times: number[];
    readonly last: number | null;
    readonly yours: boolean;
}

// Timothy's builds commit as you: what was committed during one isn't yours
const BUILD_GRACE_S = 10 * 60;
const LOG_MAX = 20_000;

async function repoCommits(repo: string, since: number, spans: readonly (readonly [number, number])[]): Promise<RepoCommits> {
    const email = (await git(repo, ["config", "user.email"])).out.toLowerCase();
    // No --since: git stops walking at the first older commit it meets, and history isn't always in date order
    const log = await git(repo, ["log", "--all", `-${LOG_MAX}`, "--format=%at %ct %ae"]);
    const mine = (ae: string) => !email || ae.toLowerCase() === email;
    const his = (ct: number) => spans.some(([from, to]) => ct >= from && ct <= to);
    const yours: number[] = [];
    for (const line of log.code === 0 ? log.out.split("\n") : []) {
        const [at, ct, ae = ""] = line.split(" ");
        if (at && mine(ae) && !his(Number(ct))) yours.push(Number(at));
    }
    return { times: yours.filter((t) => t >= since), last: yours.length ? Math.max(...yours) : null, yours: !!email };
}

/** Your habits across the projects' repos, as of `at` */
export async function workHabits(store: Store, projects: readonly Project[], at = new Date()): Promise<Habits> {
    const since = Math.floor((at.getTime() - HABIT_DAYS * DAY) / 1000);
    let yoursOnly = true;
    const counted = new Map<string, number[]>();
    const per = await Promise.all(
        projects.map(async (p): Promise<ProjectHabits> => {
            const repos = [...new Set((await Promise.all(p.codeFolders.map(repoRoot))).filter((r): r is string => r !== null))];
            const spans = store
                .builds(p.id, 100)
                .map((b) => [Date.parse(b.startedAt) / 1000, (b.finishedAt ? Date.parse(b.finishedAt) : at.getTime()) / 1000 + BUILD_GRACE_S] as const);
            const found = await Promise.all(repos.map((r) => repoCommits(r, since, spans)));
            if (found.some((f) => !f.yours)) yoursOnly = false;
            const times = found.flatMap((f) => f.times);
            // A repo in two projects counts once overall
            for (const [i, r] of repos.entries()) if (!counted.has(r)) counted.set(r, found[i]!.times);
            const lasts = found.flatMap((f) => (f.last === null ? [] : [f.last]));
            const last = lasts.length ? Math.max(...lasts) : null;
            const { byWeekday, byHour } = buckets(times);
            return {
                projectId: p.id,
                name: p.name,
                repos: repos.length,
                commits: times.length,
                byWeekday,
                byHour,
                usualHours: usualHours(byHour),
                lastCommitAt: last === null ? null : new Date(last * 1000).toISOString(),
                quietDays: last === null ? null : Math.floor((at.getTime() - last * 1000) / DAY),
            };
        }),
    );
    const all = [...counted.values()].flat();
    const { byWeekday, byHour } = buckets(all);
    const usual = usualHours(byHour);
    return {
        since: new Date(since * 1000).toISOString(),
        yoursOnly,
        commits: all.length,
        byWeekday,
        byHour,
        usualHours: usual,
        quietHours: usual && usual.from !== usual.to ? { from: usual.to, to: usual.from } : null,
        projects: per,
    };
}
