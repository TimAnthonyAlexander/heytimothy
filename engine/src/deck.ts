// The weekly presentation: one self-contained HTML file per week, made when the week's freeze
// opens (or when you ask), so you can go through what Timothy built before you decide. The
// harness lays out the slides from the week (week() in weeks.ts) and the screenshots each build
// took; the presenter writes the words. If it can't, the slides use the ideas' own words.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { captionShots, listShots, shotsDir, withoutShotLines } from "./browse.ts";
import type { FreezeService } from "./freeze.ts";
import type { Logos } from "./logos.ts";
import { presenterPrompt, presenterRole, type DeckChangeInput, type DeckWords } from "./roles/presenter.ts";
import { runRole } from "./roles/runner.ts";
import type { SettingsService } from "./settings.ts";
import type { Deck, Project, Store } from "./store.ts";
import { listWeeks, week as weekOf, type Week, type WeekBuild } from "./weeks.ts";

export class DeckError extends Error {
    constructor(
        message: string,
        readonly code: "not_found" | "busy",
    ) {
        super(message);
    }
}

export interface DeckShot {
    readonly src: string;
    readonly caption: string | null;
}

export interface DeckChange {
    readonly project: string;
    readonly logo: string | null;
    readonly headline: string;
    readonly text: string;
    readonly status: string;
    readonly tryIt: string | null;
    readonly shots: readonly DeckShot[];
}

export interface DeckIdeas {
    readonly project: string;
    readonly logo: string | null;
    readonly items: readonly { readonly title: string; readonly status: string }[];
}

export interface DeckData {
    readonly label: string;
    readonly opening: string;
    readonly stats: string;
    readonly changes: readonly DeckChange[];
    readonly ideas: readonly DeckIdeas[];
    readonly madeAt: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Inline `code` in plain text, the rest escaped; Markdown emphasis dropped
const inline = (s: string) =>
    esc(s.replace(/\*\*|__/g, ""))
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .trim();

const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".ico": "image/x-icon", ".gif": "image/gif" };

/** A file as a data address, so the deck is one file you can send */
export function dataUri(path: string, type?: string): string | null {
    try {
        return `data:${type ?? MIME[extname(path).toLowerCase()] ?? "application/octet-stream"};base64,${readFileSync(path).toString("base64")}`;
    } catch {
        return null;
    }
}

/** "Dec 14 – 21", "Nov 30 – Dec 6" */
export function weekLabel(start: string, end: string): string {
    const a = new Date(start);
    const b = new Date(end);
    const month = (d: Date) => d.toLocaleDateString("en-US", { month: "short" });
    if (a.toDateString() === b.toDateString()) return `${month(a)} ${a.getDate()}`;
    if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return `${month(a)} ${a.getDate()} – ${b.getDate()}`;
    return `${month(a)} ${a.getDate()} – ${month(b)} ${b.getDate()}`;
}

const STATUS: Record<string, string> = {
    merged: "Merged",
    waiting: "Waiting for your review",
    merging: "Being merged",
    approved: "Merged",
    changed: "Sent back",
};

function buildStatus(b: WeekBuild): string {
    if (b.merge === "merged" || b.review === "approved") return STATUS.merged!;
    return STATUS[b.review ?? "waiting"] ?? STATUS.waiting!;
}

const IDEA_STATUS = (status: string, by: string | null) =>
    status === "open" ? "Waiting for you" : status === "go" ? (by === "bar" ? "Going ahead" : "Go") : status === "deferred" ? "Deferred" : "Vetoed";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The steps of "How to try it" as list items, at most a few
function steps(tryIt: string): string[] {
    return tryIt
        .split("\n")
        .map((l) => l.replace(/^\s*(\d+[.)]|[-*+])\s+/, "").trim())
        .filter(Boolean)
        .slice(0, 5);
}

const MAX_IDEAS = 8;

export function renderDeck(d: DeckData): string {
    const kicker = (project: string, logo: string | null) => `<div class="project">${logo ? `<img class="logo" src="${logo}" alt="">` : ""}<span>${esc(project)}</span></div>`;
    const slides: string[] = [];
    slides.push(`<section class="slide title"><div class="pad">
<div class="kicker">Hey Timothy · ${esc(d.label)}</div>
<h1${d.opening.length > 110 ? ' class="long"' : ""}>${esc(d.opening)}</h1>
<p class="stats">${esc(d.stats)}</p>
<p class="hint">Use the arrow keys, or click, to go through it.</p>
</div></section>`);
    for (const c of d.changes) {
        const [first, ...more] = c.shots;
        const tried = c.tryIt ? steps(c.tryIt) : [];
        const words = `<div class="words">
${kicker(c.project, c.logo)}
<h2>${esc(c.headline)}</h2>
<p class="text">${esc(c.text)}</p>
<span class="status${c.status === "Merged" ? " merged" : ""}">${esc(c.status)}</span>
${tried.length ? `<div class="try"><div class="label">How to try it</div><ol>${tried.map((s) => `<li>${inline(s)}</li>`).join("")}</ol></div>` : ""}
</div>`;
        const figure = (s: DeckShot) => `<figure class="shot"><img src="${s.src}" alt="">${s.caption ? `<figcaption>${esc(s.caption)}</figcaption>` : ""}</figure>`;
        slides.push(first ? `<section class="slide change"><div class="pad grid">${words}${figure(first)}</div></section>` : `<section class="slide change wide"><div class="pad">${words}</div></section>`);
        for (const s of more) {
            slides.push(`<section class="slide more"><div class="pad">
<div class="head">${kicker(c.project, c.logo)}<h3>${esc(c.headline)}</h3></div>
${figure(s)}
</div></section>`);
        }
    }
    for (const p of d.ideas) {
        const shown = p.items.slice(0, MAX_IDEAS);
        slides.push(`<section class="slide ideas"><div class="pad">
${kicker(p.project, p.logo)}
<h2>${p.items.length === 1 ? "One new idea" : `${p.items.length} new ideas`}</h2>
<ul${shown.length > 4 ? ' class="two"' : ""}>${shown.map((i) => `<li><span>${esc(i.title)}</span><span class="tag">${esc(i.status)}</span></li>`).join("")}</ul>
${p.items.length > shown.length ? `<p class="more-ideas">and ${p.items.length - shown.length} more</p>` : ""}
</div></section>`);
    }
    slides.push(`<section class="slide end"><div class="pad">
<h1>That's the week.</h1>
<p class="stats">Made by Timothy on ${esc(new Date(d.madeAt).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }))}.</p>
</div></section>`);

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hey Timothy · ${esc(d.label)}</title>
<style>${CSS}</style>
</head>
<body>
<main class="deck">
${slides.join("\n")}
</main>
<div class="count"></div>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

const CSS = `
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:#ececf0;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.deck{position:fixed;inset:0;display:grid;place-items:center}
.slide{display:none;grid-area:1/1;width:min(100vw,calc(100vh*16/9));aspect-ratio:16/9;background:#fff;container-type:size;overflow:hidden}
.slide.on{display:block}
.pad{height:100%;padding:6cqw 7cqw}
.kicker,.project{font-size:1.35cqw;color:#6e6e73;display:flex;align-items:center;gap:.8cqw}
.logo{width:2.2cqw;height:2.2cqw;border-radius:.5cqw;object-fit:contain}
h1,h2,h3{margin:0;font-weight:650;letter-spacing:-0.02em;color:#1d1d1f}
.title .pad,.end .pad{display:flex;flex-direction:column;justify-content:center;gap:2.2cqw}
.title h1,.end h1{font-size:4.4cqw;line-height:1.12;max-width:68cqw}
.title h1.long{font-size:3.3cqw;line-height:1.18;max-width:72cqw}
.stats{margin:0;font-size:1.6cqw;color:#6e6e73}
.hint{margin:3cqw 0 0;font-size:1.1cqw;color:#a1a1a6}
.grid{display:grid;grid-template-columns:31cqw minmax(0,1fr);gap:4.5cqw;align-items:center}
.words{display:flex;flex-direction:column;gap:1.5cqw;min-width:0}
.change h2{font-size:3cqw;line-height:1.15}
.change.wide .pad{display:flex;align-items:center}
.change.wide .words{max-width:62cqw}
.change.wide h2{font-size:4cqw}
.text{margin:0;font-size:1.55cqw;line-height:1.45;color:#3a3a3c}
.change.wide .text{font-size:1.9cqw}
.status{align-self:flex-start;font-size:1.1cqw;font-weight:600;padding:.45cqw 1cqw;border-radius:99px;background:#f2f2f5;color:#6e6e73}
.status.merged{background:#e9eefa;color:#2350b8}
.try{margin-top:.8cqw;padding-top:1.4cqw;border-top:1px solid #e5e5ea}
.label{font-size:1.05cqw;font-weight:600;color:#6e6e73;margin-bottom:.6cqw}
.try ol{margin:0;padding-left:1.6cqw;font-size:1.15cqw;line-height:1.5;color:#3a3a3c}
code{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:.92em;background:#f2f2f5;padding:.05em .3em;border-radius:.3em}
.shot{margin:0;display:flex;flex-direction:column;align-items:center;gap:1.2cqw;min-width:0}
.shot img{display:block;max-width:100%;max-height:68cqh;border-radius:1cqw;border:1px solid rgba(0,0,0,.07);box-shadow:0 .8cqw 3.2cqw rgba(0,0,0,.10)}
.shot figcaption{font-size:1.2cqw;color:#6e6e73;text-align:center}
.more .pad{display:flex;flex-direction:column;gap:2cqw}
.more .head{display:flex;align-items:baseline;gap:1.4cqw}
.more h3{font-size:1.6cqw}
.more .shot{flex:1;justify-content:center}
.more .shot img{max-height:70cqh}
.ideas .pad{display:flex;flex-direction:column;gap:1.6cqw}
.ideas h2{font-size:3cqw}
.ideas ul{list-style:none;margin:1cqw 0 0;padding:0;max-width:62cqw}
.ideas ul.two{columns:2;column-gap:5cqw;max-width:none}
.ideas li{break-inside:avoid;display:flex;justify-content:space-between;align-items:baseline;gap:2cqw;padding:1.1cqw 0;border-top:1px solid #e5e5ea;font-size:1.5cqw}
.tag{flex-shrink:0;font-size:1.1cqw;color:#6e6e73}
.more-ideas{margin:0;font-size:1.2cqw;color:#6e6e73}
.count{position:fixed;right:16px;bottom:12px;font-size:12px;color:#8e8e93;font-variant-numeric:tabular-nums}
@media print{
  @page{size:1600px 900px;margin:0}
  html,body{background:#fff}
  .deck{position:static;display:block}
  .slide{display:block!important;width:1600px;height:900px;break-after:page}
  .count,.hint{display:none}
}
`;

const SCRIPT = `
var s=[].slice.call(document.querySelectorAll('.slide')),i=0,c=document.querySelector('.count');
function go(n){i=Math.max(0,Math.min(s.length-1,n));s.forEach(function(x,j){x.classList.toggle('on',j===i)});c.textContent=(i+1)+' / '+s.length;try{history.replaceState(null,'','#'+(i+1))}catch(e){}}
addEventListener('keydown',function(e){var k=e.key;if(k==='ArrowRight'||k==='ArrowDown'||k==='PageDown'||k===' '||k==='Enter'){go(i+1);e.preventDefault()}else if(k==='ArrowLeft'||k==='ArrowUp'||k==='PageUp'||k==='Backspace'){go(i-1);e.preventDefault()}else if(k==='Home'){go(0)}else if(k==='End'){go(s.length-1)}});
addEventListener('click',function(e){go(e.clientX>innerWidth/3?i+1:i-1)});
go((parseInt(location.hash.slice(1),10)||1)-1);
`;

/** The changes a week shows: each idea's last build that finished with commits and wasn't declined */
const shown = (w: Week) => w.projects.flatMap((p) => p.builds.filter((b) => b.status === "done" && b.commits > 0 && b.review !== "declined" && b.review !== "reworked").map((b) => ({ p, b })));

/** The first sentences of a text, up to about `max` characters */
const sentences = (text: string, max = 280) => {
    const parts = text.split(/(?<=[.!?])\s+/);
    let out = "";
    for (const s of parts) {
        if (out && out.length + s.length > max) break;
        out = out ? `${out} ${s}` : s;
    }
    return out.length > max + 120 ? `${out.slice(0, max).trimEnd()}…` : out;
};

export class Decks {
    private readonly making = new Map<number, Promise<void>>();

    constructor(
        private readonly store: Store,
        private readonly config: SettingsService,
        private readonly freeze: FreezeService,
        private readonly home: string,
        private readonly logos: Logos | null = null,
    ) {}

    file(weekId: number): string {
        return join(this.home, "decks", `week-${weekId}.html`);
    }

    /** The finished HTML, or null when there's none */
    html(weekId: number): string | null {
        const deck = this.store.getDeck(weekId);
        const file = this.file(weekId);
        return deck?.madeAt && existsSync(file) ? readFileSync(file, "utf8") : null;
    }

    /** Starts making a week's presentation ("current": the running week) and returns at once */
    make(id: number | "current", auto = false): Deck {
        const weeks = listWeeks(this.store);
        const weekId = id === "current" ? (weeks.find((w) => w.current)?.id ?? null) : weeks.some((w) => w.id === id) ? id : null;
        if (weekId === null) throw new DeckError("No such week.", "not_found");
        if (this.making.has(weekId)) throw new DeckError("It's being made right now.", "busy");
        this.store.startDeck(weekId);
        const job = weekOf({ store: this.store, config: this.config, freeze: this.freeze }, weekId)
            .then((w) => {
                if (!w) throw new Error("No such week.");
                return this.build(w, auto);
            })
            .catch((e: Error) => this.store.finishDeck(weekId, { ok: false, note: e.message, slides: 0 }))
            .finally(() => this.making.delete(weekId));
        this.making.set(weekId, job);
        return this.store.getDeck(weekId)!;
    }

    /** When a freeze opens, the week it closes gets its presentation, once */
    tick(): void {
        const open = this.store.openFreeze();
        if (!open || this.store.getDeck(open.id) || this.making.has(open.id)) return;
        try {
            this.make(open.id, true);
        } catch {
            // Nothing to show yet: no week has begun
        }
    }

    /** For tests: wait until a week's deck is done */
    settled(weekId: number): Promise<void> {
        return this.making.get(weekId) ?? Promise.resolve();
    }

    private async build(w: Week, auto: boolean): Promise<void> {
        const changes = shown(w);
        const projects = new Map(this.store.listProjects().map((p) => [p.id, p]));
        const label = weekLabel(w.start, w.end ?? new Date().toISOString());
        const inputs: DeckChangeInput[] = changes.map(({ p, b }) => {
            const job = `build-${b.buildId}`;
            const build = this.store.getBuild(b.buildId);
            return {
                buildId: b.buildId,
                project: p.name,
                title: b.title,
                what: this.store.getProposal(b.proposalId)?.what ?? "",
                summary: withoutShotLines(b.summary, job),
                shots: captionShots(listShots(this.home, job), build?.summary ?? null).flatMap((s) => (s.caption ? [s.caption] : [])),
            };
        });

        const settings = this.config.effective();
        let words: DeckWords | null = null;
        let note: string | null = null;
        if (inputs.length + w.totals.ideas > 0) {
            const out = await runRole(presenterRole(settings.models.summary, inputs.map((c) => c.buildId)), presenterPrompt(label, inputs, w.totals.ideas), null, {
                baseUrl: settings.dario.baseUrl,
                store: this.store,
                auto,
            }).catch((e: Error) => ({ result: null, error: e.message }));
            words = out.result;
            if (!words) note = `The words are the ideas' own: the presenter didn't answer (${out.error ?? "no reason given"}).`;
        }

        const logo = async (project: Project | undefined) => {
            const found = project && this.logos ? await this.logos.of(project).catch(() => null) : null;
            return found ? dataUri(found.path, found.type) : null;
        };
        const deckChanges: DeckChange[] = [];
        for (const { p, b } of changes) {
            const said = words?.changes.find((c) => c.buildId === b.buildId);
            const job = `build-${b.buildId}`;
            const build = this.store.getBuild(b.buildId);
            const shots = captionShots(listShots(this.home, job), build?.summary ?? null).flatMap((s) => {
                const src = dataUri(join(shotsDir(this.home, job), s.file));
                return src ? [{ src, caption: s.caption }] : [];
            });
            deckChanges.push({
                project: p.name,
                logo: await logo(projects.get(p.projectId)),
                headline: said?.headline ?? b.title,
                text: said?.text ?? sentences(this.store.getProposal(b.proposalId)?.what ?? ""),
                status: buildStatus(b),
                tryIt: b.tryIt && (withoutShotLines(b.tryIt, job) || null),
                shots,
            });
        }
        const ideas: DeckIdeas[] = [];
        for (const p of w.projects) {
            if (!p.ideas.length) continue;
            ideas.push({ project: p.name, logo: await logo(projects.get(p.projectId)), items: p.ideas.map((i) => ({ title: i.title, status: IDEA_STATUS(i.status, i.decidedBy) })) });
        }
        const merged = changes.filter(({ b }) => buildStatus(b) === "Merged").length;
        const stats = [count(changes.length, "change built", "changes built"), ...(merged ? [`${merged} merged`] : []), count(w.totals.ideas, "new idea", "new ideas")].join(" · ");
        const opening =
            words?.opening ??
            (changes.length ? `This week I built ${count(changes.length, "change", "changes")} and had ${count(w.totals.ideas, "new idea", "new ideas")}.` : w.totals.ideas ? `This week I had ${count(w.totals.ideas, "new idea", "new ideas")}, and built nothing yet.` : "A quiet week: nothing built, no new ideas.");

        const data: DeckData = { label, opening, stats, changes: deckChanges, ideas, madeAt: new Date().toISOString() };
        const html = renderDeck(data);
        const file = this.file(w.id);
        mkdirSync(join(this.home, "decks"), { recursive: true });
        // Written whole through a temp file: the earlier deck stays until the new one is there
        writeFileSync(`${file}.tmp`, html);
        renameSync(`${file}.tmp`, file);
        const slides = 2 + deckChanges.reduce((n, c) => n + Math.max(1, c.shots.length), 0) + ideas.length;
        this.store.finishDeck(w.id, { ok: true, note, slides });
    }
}
