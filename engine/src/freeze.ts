import type { SettingsService } from "./settings.ts";
import type { Freeze, Proposal, ProposalStatus, Store } from "./store.ts";

// The weekly freeze. It opens on its day and hour, nothing new starts while it's open,
// and you go Go / Defer / Veto through what Timothy proposes. What you leave open is
// decided by the project's bar when the freeze closes: inside the bar it goes ahead,
// anything above it waits for your yes at the next freeze.

export type Bar = "nothing" | "minor_fixes" | "small_features" | "anything";

const SIZES = ["XS", "S", "M", "L"] as const;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// A freeze opened by hand this close before the scheduled one counts as that week's.
const COVERS_SLOT_WITHIN = 4 * DAY;
const POSTPONED_KEY = "freeze.postponedUntil";

/** Whether the bar lets this go ahead without you. Business and money calls never do. */
export function withinBar(p: Pick<Proposal, "kind" | "size">, bar: Bar): boolean {
    if (p.kind === "business") return false;
    const size = SIZES.indexOf(p.size);
    switch (bar) {
        case "nothing":
            return false;
        case "minor_fixes":
            return p.kind === "fix" && size <= SIZES.indexOf("S");
        case "small_features":
            return size <= SIZES.indexOf("S");
        case "anything":
            return true;
    }
}

/** The first scheduled slot (weekday at hour, local time) after `after` */
export function nextSlot(after: Date, weekday: string, hour: number): Date {
    const d = new Date(after);
    d.setHours(hour, 0, 0, 0);
    const target = WEEKDAYS.indexOf(weekday);
    d.setDate(d.getDate() + ((target - d.getDay() + 7) % 7));
    if (d <= after) d.setDate(d.getDate() + 7);
    return d;
}

export type Decision = "go" | "defer" | "veto" | "undo" | "not_now";

export class FreezeError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "no_open_freeze" | "already_open" | "bad_decision",
    ) {
        super(message);
    }
}

export class FreezeService {
    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
    ) {}

    /** When the next freeze opens, given the last one and any postponement */
    nextAt(now: Date): Date {
        const { weekday, hour } = this.config.effective().freeze;
        const last = this.store.lastFreeze();
        // Never had one: the first is the coming slot, not one that passed before Timothy existed
        let slot = nextSlot(last ? new Date(last.openedAt) : now, weekday, hour);
        if (last && slot.getTime() - new Date(last.openedAt).getTime() < COVERS_SLOT_WITHIN) slot = nextSlot(slot, weekday, hour);
        const postponed = this.store.getState(POSTPONED_KEY);
        return postponed && new Date(postponed) > slot ? new Date(postponed) : slot;
    }

    /** Opens a freeze that's due and closes one whose time ran out; run every minute */
    tick(now = new Date()): void {
        const open = this.store.openFreeze();
        if (open) {
            if (now >= new Date(open.closesAt)) this.close("auto");
            return;
        }
        if (now >= this.nextAt(now)) this.open(now);
    }

    open(now = new Date()): Freeze {
        if (this.store.openFreeze()) throw new FreezeError("A freeze is already open.", "already_open");
        this.store.setState(POSTPONED_KEY, null);
        const hours = this.config.effective().freeze.autoCloseHours;
        return this.store.startFreeze(now.toISOString(), new Date(now.getTime() + hours * HOUR).toISOString());
    }

    /** Ends the open freeze: what you left open goes ahead if it's within its project's bar, else waits */
    close(by: "you" | "auto"): void {
        const open = this.store.openFreeze();
        if (!open) throw new FreezeError("No freeze is open.", "no_open_freeze");
        for (const p of this.store.proposalsWithStatus(["open"])) {
            const bar = this.config.effective(p.projectId).freeze.bar as Bar;
            this.store.decide(p.id, withinBar(p, bar) ? "go" : "deferred", withinBar(p, bar) ? "bar" : null);
        }
        this.store.endFreeze(open.id, by);
    }

    /** "Not today": an open freeze stays open a day longer; a coming one opens a day later */
    postpone(now = new Date()): void {
        const open = this.store.openFreeze();
        if (open) {
            this.store.extendFreeze(open.id, new Date(new Date(open.closesAt).getTime() + DAY).toISOString());
            return;
        }
        this.store.setState(POSTPONED_KEY, new Date(this.nextAt(now).getTime() + DAY).toISOString());
    }

    decide(proposalId: number, decision: Decision): Proposal {
        const p = this.store.getProposal(proposalId);
        if (!p) throw new FreezeError("No such proposal.", "not_found");
        const statuses: Record<Exclude<Decision, "not_now">, ProposalStatus> = { go: "go", defer: "deferred", veto: "vetoed", undo: "open" };
        if (decision === "not_now") {
            // An urgent one you'd rather leave for the freeze
            this.store.setUrgent(p.id, false);
        } else if (decision in statuses) {
            this.store.decide(p.id, statuses[decision], decision === "undo" ? null : "you");
        } else {
            throw new FreezeError(`Unknown decision ${decision}.`, "bad_decision");
        }
        return this.store.getProposal(p.id)!;
    }

    /** Everything the freeze page shows */
    overview(now = new Date()) {
        const open = this.store.openFreeze();
        const waiting = this.store.proposalsWithStatus(["open", "deferred"]);
        const decided = open ? this.store.proposalsDecidedSince(open.openedAt).filter((p) => p.status === "go" || p.status === "vetoed") : [];
        const projects = this.store.listProjects().map((project) => ({
            project,
            bar: this.config.effective(project.id).freeze.bar as Bar,
            waiting: waiting.filter((p) => p.projectId === project.id),
            decided: decided.filter((p) => p.projectId === project.id),
        }));
        return {
            freeze: open,
            nextAt: open ? null : this.nextAt(now).toISOString(),
            last: open ? null : this.lastClosed(now),
            projects,
            urgent: waiting.filter((p) => p.urgent && p.status === "open"),
        };
    }

    /** The freeze that closed this past week, with what came of it */
    private lastClosed(now: Date) {
        const last = this.store.lastFreeze();
        if (!last?.closedAt || now.getTime() - new Date(last.closedAt).getTime() > 7 * DAY) return null;
        const decided = this.store.proposalsDecidedSince(last.openedAt);
        return {
            ...last,
            go: decided.filter((p) => p.status === "go").length,
            waiting: this.store.proposalsWithStatus(["deferred"]).length,
            vetoed: decided.filter((p) => p.status === "vetoed").length,
        };
    }
}
