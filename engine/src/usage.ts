// Your Claude plan's usage windows, as dario reads them (GET /usage), and the tokens Timothy
// used per project today. dario learns a seat's 5-hour and weekly usage from the responses it
// serves; it may pool several seats and routes each request itself. Nothing here ever blocks
// on dario: a failed or slow read is simply "unknown", and unknown never holds him back.
import type { Settings, SettingsService } from "./settings.ts";
import type { Store } from "./store.ts";

/** One window of one seat; `resetAt` null when dario doesn't know */
export interface WindowUse {
    readonly usedPercent: number;
    readonly resetAt: string | null;
}

export interface SeatUse {
    readonly alias: string;
    // dario routes to this one next
    readonly lead: boolean;
    // The reading is too old to go by (dario hasn't served from this seat lately)
    readonly stale: boolean;
    readonly limitReached: boolean;
    readonly fiveHour: WindowUse | null;
    readonly week: WindowUse | null;
    readonly readingAgeMs: number | null;
}

/**
 * What matters for Claude: the 5-hour and weekly window of the seat with the most room, of
 * those with a fresh reading. null windows: unknown (no fresh reading, or no answer).
 */
export interface UsageView {
    readonly fiveHour: WindowUse | null;
    readonly week: WindowUse | null;
    // The seat both windows come from
    readonly seat: string | null;
    readonly seats: readonly SeatUse[];
    // When dario was last asked successfully; null: never answered
    readonly readAt: string | null;
}

export const UNKNOWN: UsageView = { fiveHour: null, week: null, seat: null, seats: [], readAt: null };

// dario's own limit for a reading worth a pace (paceMaxReadingAgeMs), when it doesn't say
const STALE_AFTER_MS = 3_600_000;
const TIMEOUT_MS = 1_500;
const REFRESH_MS = 60_000;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** A window as it stands at `now`: one whose reset passed has started over (nothing used since, as far as dario knows) */
function windowOf(raw: unknown, now: number): WindowUse | null {
    const w = obj(raw);
    const used = num(w?.usedPercent);
    if (!w || used === null) return null;
    const resetAt = num(w.resetAt);
    if (resetAt !== null && resetAt <= now) return { usedPercent: 0, resetAt: null };
    return { usedPercent: Math.max(0, Math.min(100, used)), resetAt: resetAt === null ? null : new Date(resetAt).toISOString() };
}

/** dario's GET /usage body, reduced to the Claude seats and the best of them; anything unreadable is unknown */
export function reduceUsage(body: unknown, now: number): UsageView {
    const b = obj(body);
    if (!b || !Array.isArray(b.seats)) return UNKNOWN;
    const staleAfter = num(b.paceMaxReadingAgeMs) ?? STALE_AFTER_MS;
    const lead = obj(obj(b.summary)?.claude)?.lead;
    const seats: SeatUse[] = b.seats.flatMap((raw): SeatUse[] => {
        const s = obj(raw);
        if (!s || s.provider !== "claude" || typeof s.alias !== "string") return [];
        const windows = Array.isArray(s.windows) ? s.windows : [];
        const named = (name: string) => windowOf(windows.find((w) => obj(w)?.name === name), now);
        const age = num(s.readingAgeMs);
        return [
            {
                alias: s.alias,
                lead: s.alias === lead,
                stale: age === null || age > staleAfter || s.pace7dReason === "stale-reading",
                // dario says null when not; anything else means the seat is held back
                limitReached: s.limitReached !== null && s.limitReached !== undefined && s.limitReached !== false,
                fiveHour: named("5h"),
                week: named("7d"),
                readingAgeMs: age,
            },
        ];
    });
    // A seat at its limit has no room, whatever the windows say
    const room = (s: SeatUse) => (s.limitReached ? 100 : Math.max(s.fiveHour?.usedPercent ?? 0, s.week?.usedPercent ?? 0));
    const fresh = seats.filter((s) => !s.stale && (s.fiveHour || s.week || s.limitReached));
    // The most room left in both windows; on a tie, the one dario leads with
    const best = [...fresh].sort((x, y) => room(x) - room(y) || Number(y.lead) - Number(x.lead))[0];
    // Every fresh seat at its limit: counted as a full 5-hour window, which is what usually stops it
    const fiveHour = best?.limitReached ? { usedPercent: 100, resetAt: best.fiveHour?.resetAt ?? null } : (best?.fiveHour ?? null);
    return {
        fiveHour,
        week: best?.week ?? null,
        seat: best?.alias ?? null,
        seats,
        readAt: new Date(now).toISOString(),
    };
}

export type UsageFetch = (baseUrl: string) => Promise<unknown | null>;

/** GET /usage with a short timeout; null on anything but a JSON answer */
export const fetchUsage: UsageFetch = async (baseUrl) => {
    try {
        const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/usage`, {
            headers: { "x-api-key": process.env.DARIO_API_KEY ?? "dario" },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        return res.ok ? await res.json() : null;
    } catch {
        return null;
    }
};

/**
 * dario's usage, asked at most once a minute. `read` waits for a fresh answer (the scheduler,
 * before deciding); `peek` answers at once from the last one and asks again in the background
 * (the Now page, polled every second). A failed read is unknown, not the last good reading:
 * an old reading is exactly what shouldn't hold him back.
 */
export class UsageService {
    private last: { at: number; view: UsageView } | null = null;
    private inflight: Promise<UsageView> | null = null;

    constructor(
        private readonly config: SettingsService,
        private readonly get: UsageFetch = fetchUsage,
        private readonly clock: () => number = Date.now,
    ) {}

    async read(): Promise<UsageView> {
        const now = this.clock();
        if (this.last && now - this.last.at < REFRESH_MS) return this.last.view;
        this.inflight ??= this.get(this.config.effective().dario.baseUrl)
            .catch(() => null)
            .then((body) => {
                const at = this.clock();
                const view = body === null ? UNKNOWN : reduceUsage(body, at);
                this.last = { at, view };
                return view;
            })
            .finally(() => {
                this.inflight = null;
            });
        return this.inflight;
    }

    peek(): UsageView {
        const now = this.clock();
        if (!this.last || now - this.last.at >= REFRESH_MS) void this.read();
        return this.last?.view ?? UNKNOWN;
    }

    /** For tests: the next read asks dario again */
    forget(): void {
        this.last = null;
    }
}

/** The usage limits that hold now: the 5-hour one by day (8 AM to 10 PM, the scheduler's daytime) or by night, and the week's */
export function limitsAt(u: Settings["usage"], at: Date): { fiveHour: number; week: number } {
    const day = at.getHours() >= 8 && at.getHours() < 22;
    return { fiveHour: day ? u.dayFiveHour : u.nightFiveHour, week: u.week };
}

// What a token read from the prompt cache counts as, against the budget: about its price
export const CACHE_READ_WEIGHT = 0.1;

/** The day's start (local midnight) */
export const startOfDay = (at: Date) => {
    const d = new Date(at);
    d.setHours(0, 0, 0, 0);
    return d;
};

export interface ProjectTokensToday {
    readonly projectId: number;
    // Weighted (cache reads a tenth), what the budget counts: his own, and yours (Change, notes)
    readonly auto: number;
    readonly yours: number;
}

export const weighed = (t: { input: number; output: number; cacheRead: number; cacheWrite: number }) => Math.round(t.input + t.output + t.cacheWrite + t.cacheRead * CACHE_READ_WEIGHT);

/** Today's tokens per project, his own and yours apart */
export function tokensToday(store: Store, at: Date): ProjectTokensToday[] {
    const by = new Map<number, { auto: number; yours: number }>();
    for (const t of store.tokensSince(startOfDay(at).toISOString())) {
        const e = by.get(t.projectId) ?? { auto: 0, yours: 0 };
        if (t.auto) e.auto += weighed(t);
        else e.yours += weighed(t);
        by.set(t.projectId, e);
    }
    return [...by].map(([projectId, e]) => ({ projectId, ...e }));
}

export interface UsageReport extends UsageView {
    readonly limits: { readonly fiveHour: number; readonly week: number };
    // Today's tokens per project (weighted as the budget counts them), with its budget in tokens (null: none)
    readonly today: readonly { readonly projectId: number; readonly project: string; readonly auto: number; readonly yours: number; readonly budget: number | null; readonly over: boolean }[];
}

/** Everything about usage, for Settings and Talk: the windows per seat, the limits now, and today's tokens per project */
export async function usageReport(store: Store, config: SettingsService, usage: UsageService | null, at = new Date()): Promise<UsageReport> {
    const view = usage ? await usage.read() : UNKNOWN;
    const tokens = tokensToday(store, at);
    return {
        ...view,
        limits: limitsAt(config.effective().usage, at),
        today: store.listProjects().map((p) => {
            const t = tokens.find((x) => x.projectId === p.id) ?? { auto: 0, yours: 0 };
            const millions = config.effective(p.id).budget.millionsPerDay;
            const budget = millions > 0 ? Math.round(millions * 1_000_000) : null;
            return { projectId: p.id, project: p.name, auto: t.auto, yours: t.yours, budget, over: budget !== null && t.auto >= budget };
        }),
    };
}

/** The project's daily budget for his own work is used up (no budget: never) */
export function overBudget(store: Store, config: SettingsService, projectId: number, at: Date): boolean {
    const millions = config.effective(projectId).budget.millionsPerDay;
    if (!(millions > 0)) return false;
    const used = tokensToday(store, at).find((t) => t.projectId === projectId)?.auto ?? 0;
    return used >= millions * 1_000_000;
}
