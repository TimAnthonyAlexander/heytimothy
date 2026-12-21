// A project's logo, found in its code folders: the app icon, the touch icon, a square logo.
// No model call and no setting: a short walk over the folders, scored by name, shape and
// place, cached for a while. The app shows it where it shows the project's letter.

import { open, readdir, stat } from "node:fs/promises";
import { basename, extname, join, relative, sep } from "node:path";
import type { Project } from "./store.ts";
import { SKIPPED_DIRS } from "./tools/projectFiles.ts";

export interface Logo {
    readonly path: string;
    readonly type: string;
    // Changes when the file does, so the app knows to ask again
    readonly version: string;
}

const TYPES: Record<string, string> = {
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
};

// Folders that hold no logo of the project's own, or hold other people's (uploads)
const SKIP = new Set([...SKIPPED_DIRS, "out", "storage", "uploads", "upload", "var", "tmp", "temp", "cache", "logs", "log", ".build", "Carthage", "xcuserdata"]);
const ASIDE = new Set(["test", "tests", "__tests__", "fixtures", "__fixtures__", "examples", "example", "demo", "demos", "docs", "stories", "e2e", "mocks", "__mocks__", "testdata"]);
const HOME = new Set(["public", "static", "assets", "brand", "branding", "resources", "res", "icons", "images", "img", "media", "www"]);
const BRAND_DIRS = new Set(["brand", "branding", "logo", "logos"]);

// A name says it's the project's own mark when every word in it is one of these (or a
// number, a size, a single letter, the project's name): "apple-touch-icon", "logo-512",
// "ye-logo-3d", "AppIcon-Light". "google-logo" and "check-icon" are someone else's.
const KEYS: Record<string, number> = { logo: 40, logomark: 40, icon: 35, appicon: 35, mark: 35, launcher: 30, favicon: 20 };
const WORDS = new Set([
    "apple", "touch", "app", "ic", "android", "chrome", "ms", "square", "round", "rounded", "light", "dark", "tinted",
    "color", "colour", "default", "main", "primary", "transparent", "border", "precomposed", "white", "black", "small",
    "large", "mono", "maskable", "any", "full", "brand", "the", "of", "x",
]);
const PENALTY: Record<string, number> = { dark: 15, tinted: 15, white: 15, black: 15, mono: 15, small: 10, square: 5, precomposed: 5, ms: 5, android: 5, chrome: 5, maskable: 5 };

const MAX_DEPTH = 6;
const MAX_ENTRIES = 20_000;
const MAX_BYTES = 4_000_000;
const TTL = 10 * 60_000;

export const words = (name: string): string[] =>
    name
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/[-_.\s@]+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/)
        .filter(Boolean);

/** Width and height from the file's first bytes, where the format says them plainly */
export function dimensions(head: Uint8Array, ext: string): { w: number; h: number } | null {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    if (ext === ".png" && head.length >= 24 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
        return { w: view.getUint32(16), h: view.getUint32(20) };
    }
    if (ext === ".ico" && head.length >= 6 && view.getUint16(2, true) === 1) {
        let best: { w: number; h: number } | null = null;
        const n = view.getUint16(4, true);
        for (let i = 0; i < n && 6 + i * 16 + 2 <= head.length; i++) {
            const w = head[6 + i * 16] || 256;
            const h = head[6 + i * 16 + 1] || 256;
            if (!best || w * h > best.w * best.h) best = { w, h };
        }
        return best;
    }
    if (ext === ".webp" && head.length >= 30 && new TextDecoder().decode(head.subarray(8, 12)) === "WEBP") {
        const chunk = new TextDecoder().decode(head.subarray(12, 16));
        if (chunk === "VP8X") return { w: 1 + (head[24]! | (head[25]! << 8) | (head[26]! << 16)), h: 1 + (head[27]! | (head[28]! << 8) | (head[29]! << 16)) };
        if (chunk === "VP8 ") return { w: view.getUint16(26, true) & 0x3fff, h: view.getUint16(28, true) & 0x3fff };
        if (chunk === "VP8L") {
            const b = view.getUint32(21, true);
            return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
        }
        return null;
    }
    if (ext === ".svg") {
        const text = new TextDecoder().decode(head);
        const svg = text.match(/<svg\b[^>]*>/i)?.[0];
        if (!svg) return null;
        const box = svg.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
        if (box) return { w: Number(box[1]), h: Number(box[2]) };
        const w = svg.match(/\bwidth\s*=\s*["']([\d.]+)(px)?["']/i);
        const h = svg.match(/\bheight\s*=\s*["']([\d.]+)(px)?["']/i);
        return w && h ? { w: Number(w[1]), h: Number(h[1]) } : null;
    }
    return null;
}

export interface Candidate {
    // Relative to its code folder, with "/" between folders
    readonly rel: string;
    readonly bytes: number;
    readonly size: { w: number; h: number } | null;
}

/**
 * How likely a file is the project's own logo, or null when it isn't one at all. `names`:
 * the project's name and its folders' names, which may appear in the file's name.
 */
export function score(c: Candidate, names: ReadonlySet<string>): number | null {
    const ext = extname(c.rel).toLowerCase();
    if (!TYPES[ext] || c.bytes === 0 || c.bytes > MAX_BYTES) return null;
    const dirs = c.rel.split("/").slice(0, -1);
    const parts = words(basename(c.rel, extname(c.rel)));
    const inAppIcon = dirs.some((d) => d.endsWith(".appiconset"));
    const inBrand = dirs.some((d) => BRAND_DIRS.has(d.toLowerCase()));
    if (!inAppIcon) {
        const known = (w: string) => w in KEYS || WORDS.has(w) || names.has(w) || /^\d+$/.test(w) || w.length === 1;
        if (!parts.every(known)) return null;
    }
    const key = Math.max(0, ...parts.map((w) => KEYS[w] ?? 0));
    let s = inAppIcon || (parts.includes("apple") && parts.includes("touch")) ? 50 : key > 0 ? key : inBrand ? 30 : -1;
    if (s < 0) return null;
    if (ext === ".svg" && parts.includes("favicon")) s += 15;

    if (c.size && c.size.w > 0 && c.size.h > 0) {
        const ratio = Math.max(c.size.w, c.size.h) / Math.min(c.size.w, c.size.h);
        // A wordmark in a square is a thin strip: the letter reads better
        if (ratio > 1.8) return null;
        s += ratio <= 1.1 ? 30 : ratio <= 1.35 ? 10 : -20;
        const side = Math.min(c.size.w, c.size.h);
        if (ext === ".svg") s += 20;
        else if (side < 24) return null;
        else s += side >= 128 ? 20 : side >= 64 ? 10 : side >= 32 ? 0 : -15;
    }
    for (const w of parts) s -= PENALTY[w] ?? 0;
    s -= dirs.length * 2;
    if (dirs.some((d) => ASIDE.has(d.toLowerCase()))) s -= 40;
    if (dirs.some((d) => HOME.has(d.toLowerCase()))) s += 5;
    if (c.bytes > 1_000_000) s -= 10;
    return s;
}

async function head(path: string, ext: string): Promise<Uint8Array> {
    const file = await open(path, "r");
    try {
        const buf = new Uint8Array(ext === ".svg" ? 4096 : 512);
        const { bytesRead } = await file.read(buf, 0, buf.length, 0);
        return buf.subarray(0, bytesRead);
    } finally {
        await file.close();
    }
}

/** The best logo in a project's code folders, or null */
export async function findLogo(project: Pick<Project, "name" | "codeFolders">): Promise<{ path: string; type: string } | null> {
    const names = new Set([...words(project.name), project.name.toLowerCase().replace(/\s+/g, ""), ...project.codeFolders.flatMap((f) => words(basename(f)))]);
    let best: { path: string; score: number } | null = null;
    for (const root of project.codeFolders) {
        let seen = 0;
        let level = [root];
        for (let depth = 0; depth <= MAX_DEPTH && level.length > 0 && seen < MAX_ENTRIES; depth++) {
            const next: string[] = [];
            for (const dir of level) {
                const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
                for (const e of entries) {
                    if (++seen > MAX_ENTRIES) break;
                    if (e.name.startsWith(".")) continue;
                    const path = join(dir, e.name);
                    if (e.isDirectory()) {
                        if (!SKIP.has(e.name)) next.push(path);
                        continue;
                    }
                    const ext = extname(e.name).toLowerCase();
                    if (!e.isFile() || !TYPES[ext]) continue;
                    const rel = relative(root, path).split(sep).join("/");
                    // Cheap check on the name first: most images aren't candidates at all
                    if (score({ rel, bytes: 1, size: null }, names) === null) continue;
                    const info = await stat(path).catch(() => null);
                    if (!info) continue;
                    const s = score({ rel, bytes: info.size, size: dimensions(await head(path, ext).catch(() => new Uint8Array()), ext) }, names);
                    if (s !== null && (!best || s > best.score || (s === best.score && path.length < best.path.length))) best = { path, score: s };
                }
            }
            level = next;
        }
    }
    return best ? { path: best.path, type: TYPES[extname(best.path).toLowerCase()]! } : null;
}

/** Each project's logo, looked for again after ten minutes or when its folders change */
export class Logos {
    private readonly cache = new Map<number, { key: string; at: number; logo: Promise<Logo | null> }>();

    constructor(private readonly find: typeof findLogo = findLogo) {}

    of(project: Project, at = Date.now()): Promise<Logo | null> {
        const key = project.codeFolders.join("\n");
        const hit = this.cache.get(project.id);
        if (hit && hit.key === key && at - hit.at < TTL) return hit.logo;
        const logo = this.find(project).then(async (found) => {
            if (!found) return null;
            const info = await stat(found.path).catch(() => null);
            if (!info) return null;
            return { ...found, version: `${Bun.hash(found.path).toString(36)}-${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}` };
        });
        this.cache.set(project.id, { key, at, logo });
        return logo;
    }
}
