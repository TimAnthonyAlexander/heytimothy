import { describe, expect, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parsePmset } from "./power.ts";
import { devConnections, lastVisit, newestFile, parseCwds, parseLsof, Signs, track, userSign } from "./signs.ts";
import { Store } from "./store.ts";
import { makeRepo } from "./testing/repo.ts";

const HOUR = 3_600_000;

// Shop's dev server (pid 10) on 3000 in ~/shop, a browser (pid 20) connected to it, Shop's
// API (pid 11) on 8000 that the dev server proxies to, and a server outside any project (pid 30)
const LSOF = [
    "p10",
    "f20",
    "n*:3000",
    "TST=LISTEN",
    "TQR=0",
    "f21",
    "n127.0.0.1:3000->127.0.0.1:50001",
    "TST=ESTABLISHED",
    "f22",
    "n127.0.0.1:50100->127.0.0.1:8000",
    "TST=ESTABLISHED",
    "p11",
    "f5",
    "n127.0.0.1:8000",
    "TST=LISTEN",
    "p20",
    "f40",
    "n127.0.0.1:50001->127.0.0.1:3000",
    "TST=ESTABLISHED",
    "f41",
    "n[::1]:50002->[::1]:3000",
    "TST=ESTABLISHED",
    "f42",
    "n10.0.0.2:50003->140.82.112.3:443",
    "TST=ESTABLISHED",
    "f43",
    "n127.0.0.1:50004->127.0.0.1:7000",
    "TST=ESTABLISHED",
    "p30",
    "f9",
    "n*:7000",
    "TST=LISTEN",
].join("\n");
const CWDS = "p10\nfcwd\nn/Users/me/shop/web\np11\nfcwd\nn/Users/me/shop\np30\nfcwd\nn/\n";
const PROJECTS = [{ id: 1, codeFolders: ["/Users/me/shop"] }];

describe("dev servers", () => {
    test("finds browser connections to servers running in a project's folder", () => {
        const conns = devConnections(parseLsof(LSOF), parseCwds(CWDS), PROJECTS, 999);
        expect(conns).toEqual([
            { key: "20 127.0.0.1:50001->127.0.0.1:3000", projectId: 1 },
            { key: "20 [::1]:50002->[::1]:3000", projectId: 1 },
        ]);
        // The engine's own server doesn't count, even inside a project
        expect(devConnections(parseLsof(LSOF), parseCwds(CWDS), PROJECTS, 10).map((c) => c.key)).toEqual(["10 127.0.0.1:50100->127.0.0.1:8000"]);
        expect(devConnections(parseLsof(LSOF), parseCwds(CWDS), [{ id: 1, codeFolders: ["/Users/me/shop/web"] }], 10)).toEqual([]);
        expect(devConnections([], new Map(), PROJECTS, 999)).toEqual([]);
    });

    const a = { key: "a", projectId: 1 };
    const b = { key: "b", projectId: 1 };
    const c = { key: "c", projectId: 1 };

    test("what's open when watching begins is old: a pinned tab never keeps a project out", () => {
        let seen = track(null, [a], 1000, new Set());
        expect(lastVisit(seen, 1)).toBe(0);
        seen = track(seen, [a], 100 * HOUR, new Set());
        expect(lastVisit(seen, 1)).toBe(0);
    });

    test("a new connection counts from when it was first seen; a gone one is forgotten", () => {
        let seen = track(null, [a], 0, new Set());
        seen = track(seen, [a, b], 5 * HOUR, new Set());
        seen = track(seen, [a, b], 6 * HOUR, new Set());
        expect(lastVisit(seen, 1)).toBe(5 * HOUR);
        expect(lastVisit(seen, 2)).toBe(0);
        seen = track(seen, [a], 7 * HOUR, new Set());
        expect(lastVisit(seen, 1)).toBe(0);
    });

    test("one that appeared while Timothy worked in that project is ignored, then and after", () => {
        let seen = track(null, [], 0, new Set());
        seen = track(seen, [a], 5 * HOUR, new Set([1]));
        seen = track(seen, [a], 6 * HOUR, new Set());
        expect(lastVisit(seen, 1)).toBe(0);
        // Working in another project doesn't hide it
        seen = track(seen, [a, c], 7 * HOUR, new Set([2]));
        expect(lastVisit(seen, 1)).toBe(7 * HOUR);
    });
});

describe("the active window", () => {
    test("what happened during Timothy's own builds isn't yours", () => {
        expect(userSign([10, 50, 30], [[40, 60]])).toBe(30);
        expect(userSign([45], [[40, 60]])).toBe(0);
        expect(userSign([], [])).toBe(0);
    });

    test("a repo: its last commit is a sign, uncommitted changes make it dirty, and his build hides his own traces", async () => {
        const repo = await makeRepo();
        const store = new Store(":memory:");
        const signs = new Signs(store);
        const p = store.createProject({ name: "Shop", codeFolders: [repo], docFolders: [], people: [] });
        const fresh = await signs.of(p);
        expect(fresh.dirty).toBe(false);
        expect(Date.now() - fresh.lastAt).toBeLessThan(60_000);

        // A build of his, from before the repo was made until now
        const run = store.startDreamRun(p.id);
        store.finishDreamRun(run.id, { ok: true, turns: 1, inputTokens: 0, outputTokens: 0, proposals: [{ title: "T", what: "W", why: "Y", kind: "fix", size: "S", urgent: false }] });
        const build = store.startBuild({ proposalId: store.proposals(p.id)[0]!.id, projectId: p.id, branch: "b", model: "m" });
        store.db.query("UPDATE build SET started_at = $at WHERE id = $id").run({ at: new Date(Date.now() - HOUR).toISOString(), id: build.id });
        expect((await new Signs(store).of(p)).lastAt).toBe(0);

        writeFileSync(join(repo, "mine.ts"), "mine");
        expect((await signs.of(p)).dirty).toBe(true);
    });

    test("files: the newest one counts, skipping hidden, dependency and build folders", async () => {
        const repo = await makeRepo();
        const old = new Date(Date.now() - 10 * HOUR);
        utimesSync(join(repo, "app.ts"), old, old);
        for (const dir of ["node_modules/x", "dist", ".cache"]) {
            mkdirSync(join(repo, dir), { recursive: true });
            writeFileSync(join(repo, dir, "new.js"), "x");
        }
        writeFileSync(join(repo, "dev.log"), "x");
        expect(Math.round(await newestFile(repo))).toBe(old.getTime());
        mkdirSync(join(repo, "src"));
        writeFileSync(join(repo, "src", "page.ts"), "x");
        expect(Date.now() - (await newestFile(repo))).toBeLessThan(60_000);
    });
});

describe("battery", () => {
    test("reads pmset", () => {
        expect(parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=23855203)\t77%; discharging; 2:43 remaining present: true\n")).toEqual({ onPower: false, percent: 77 });
        expect(parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=4653155)\t100%; charged; 0:00 remaining present: true\n")).toEqual({ onPower: true, percent: 100 });
        expect(parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=4653155)\t80%; AC attached; not charging present: true\n")).toEqual({ onPower: true, percent: 80 });
        // A desktop Mac
        expect(parsePmset("Now drawing from 'AC Power'\n")).toEqual({ onPower: true, percent: null });
        expect(parsePmset("")).toBeNull();
    });
});
