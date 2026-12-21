import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dimensions, findLogo, Logos, score, words } from "./logos.ts";
import { handle } from "./server.ts";
import { testDeps } from "./testing/deps.ts";

/** A PNG's first bytes: enough for its size */
const png = (w: number, h: number) => {
    const b = new Uint8Array(64);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, w);
    new DataView(b.buffer).setUint32(20, h);
    return b;
};

const folder = (files: Record<string, Uint8Array | string>) => {
    const root = mkdtempSync(join(tmpdir(), "heytimothy-logo-"));
    for (const [rel, body] of Object.entries(files)) {
        mkdirSync(join(root, rel, ".."), { recursive: true });
        writeFileSync(join(root, rel), body);
    }
    return root;
};

describe("which file is the logo", () => {
    test("words in a name, camel case and sizes split", () => {
        expect(words("AppIcon-Light")).toEqual(["app", "icon", "light"]);
        expect(words("android-icon-192x192")).toEqual(["android", "icon", "192", "x", "192"]);
        expect(words("logo192")).toEqual(["logo", "192"]);
        expect(words("ye-logo-3d")).toEqual(["ye", "logo", "3", "d"]);
    });

    test("sizes from the first bytes of PNG, ICO and SVG", () => {
        expect(dimensions(png(512, 512), ".png")).toEqual({ w: 512, h: 512 });
        const ico = new Uint8Array(38);
        ico.set([0, 0, 1, 0, 2, 0, 16, 16], 0);
        ico.set([0, 0], 22);
        expect(dimensions(ico, ".ico")).toEqual({ w: 256, h: 256 });
        const svg = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="x" viewBox="7 16 50 42" width="64" height="64">');
        expect(dimensions(svg, ".svg")).toEqual({ w: 50, h: 42 });
        expect(dimensions(new TextEncoder().encode('<svg width="120px" height="120px">'), ".svg")).toEqual({ w: 120, h: 120 });
    });

    test("someone else's logo, an icon of a button, a wordmark or a tiny favicon is no logo", () => {
        const names = new Set(["ollie"]);
        const big = { w: 512, h: 512 };
        expect(score({ rel: "public/google-logo.svg", bytes: 900, size: big }, names)).toBeNull();
        expect(score({ rel: "src/icons/check-icon.svg", bytes: 900, size: big }, names)).toBeNull();
        expect(score({ rel: "public/logo-text.svg", bytes: 900, size: big }, names)).toBeNull();
        expect(score({ rel: "img/logo.svg", bytes: 900, size: { w: 260, h: 120 } }, names)).toBeNull();
        expect(score({ rel: "public/favicon-16x16.png", bytes: 900, size: { w: 16, h: 16 } }, names)).toBeNull();
        expect(score({ rel: "public/photo.png", bytes: 900, size: big }, names)).toBeNull();
        expect(score({ rel: "public/ollie-logo.png", bytes: 900, size: big }, names)).not.toBeNull();
    });

    test("the app icon and the touch icon beat a favicon, and a test fixture loses", () => {
        const root = folder({
            "web/public/favicon.ico": new Uint8Array([0, 0, 1, 0, 1, 0, 32, 32]),
            "web/public/apple-touch-icon.png": png(180, 180),
            "web/public/logo-wide.png": png(800, 200),
            "web/tests/fixtures/logo.png": png(1024, 1024),
            "web/node_modules/pkg/logo.png": png(1024, 1024),
        });
        return findLogo({ name: "Units", codeFolders: [root] }).then((found) => {
            expect(found).toEqual({ path: join(root, "web/public/apple-touch-icon.png"), type: "image/png" });
        });
    });

    test("an iOS app icon counts whatever it's named; the dark one loses to the light one", async () => {
        const root = folder({
            "ios/App/Assets.xcassets/AppIcon.appiconset/AppIcon-Dark.png": png(1024, 1024),
            "ios/App/Assets.xcassets/AppIcon.appiconset/Light.png": png(1024, 1024),
        });
        expect((await findLogo({ name: "Units", codeFolders: [root] }))?.path).toBe(join(root, "ios/App/Assets.xcassets/AppIcon.appiconset/Light.png"));
    });

    test("nothing found is null", async () => {
        expect(await findLogo({ name: "Units", codeFolders: [folder({ "src/app.ts": "x" })] })).toBeNull();
        expect(await findLogo({ name: "Units", codeFolders: [] })).toBeNull();
    });
});

describe("the logo through the engine", () => {
    test("the list carries each logo's version and the file is served under its project", async () => {
        const deps = testDeps();
        const root = folder({ "public/icon.png": png(512, 512) });
        const p = deps.store.createProject({ name: "Ollie", codeFolders: [root], docFolders: [], people: [] });
        const bare = deps.store.createProject({ name: "Bare", codeFolders: [], docFolders: [], people: [] });
        const call = (path: string) => handle(new Request(`http://x${path}`, { headers: { authorization: "Bearer t" } }), deps);

        const list = (await (await call("/projects")).json()) as { projects: { id: number; logo: string | null }[] };
        expect(list.projects.find((x) => x.id === p.id)?.logo).toMatch(/^[a-z0-9]+-[a-z0-9]+-[a-z0-9]+$/);
        expect(list.projects.find((x) => x.id === bare.id)?.logo).toBeNull();

        const file = await call(`/projects/${p.id}/logo`);
        expect(file.status).toBe(200);
        expect(file.headers.get("content-type")).toBe("image/png");
        expect(new Uint8Array(await file.arrayBuffer())).toEqual(png(512, 512));
        expect((await call(`/projects/${bare.id}/logo`)).status).toBe(404);
    });

    test("found once, then remembered until its folders change", async () => {
        let looks = 0;
        const logos = new Logos(async () => {
            looks++;
            return null;
        });
        const p = { id: 1, name: "P", codeFolders: ["/a"], docFolders: [], people: [], createdAt: "", off: false };
        await logos.of(p, 0);
        await logos.of(p, 60_000);
        expect(looks).toBe(1);
        await logos.of({ ...p, codeFolders: ["/b"] }, 60_000);
        expect(looks).toBe(2);
        await logos.of({ ...p, codeFolders: ["/b"] }, 60_000 + 11 * 60_000);
        expect(looks).toBe(3);
    });
});
