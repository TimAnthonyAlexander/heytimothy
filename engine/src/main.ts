import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Aside } from "./aside.ts";
import { BuildService } from "./builds.ts";
import { Decks } from "./deck.ts";
import { databaseFile, homeDir, settingsFile } from "./paths.ts";
import { Logos } from "./logos.ts";
import { keepAwake, readBattery } from "./power.ts";
import { ReviewService } from "./reviews.ts";
import { Scheduler } from "./schedule.ts";
import { Signs } from "./signs.ts";
import { sessionExists, yeRunner } from "./ye.ts";
import { FreezeService } from "./freeze.ts";
import { handle } from "./server.ts";
import { SettingsService } from "./settings.ts";
import { Store } from "./store.ts";
import { Summaries } from "./summaries.ts";
import { overBudget, UsageService } from "./usage.ts";
import { WorkService } from "./work.ts";

// The Tauri app reads this line from stdout to learn where to reach the engine.
export const READY_PREFIX = "HEYTIMOTHY_ENGINE_READY ";

const home = homeDir();
const store = new Store(databaseFile(home));
store.failInterruptedRuns();
const config = new SettingsService(settingsFile(home), store);
const freeze = new FreezeService(store, config);
store.failInterruptedBuilds();
store.failInterruptedReviews();
store.failInterruptedDecks();
const ye = yeRunner(home, () => config.effective().browser.enabled);
const aside = new Aside(store, config, ye);
const builds = new BuildService(store, config, ye, aside, (session) => sessionExists(join(home, "ye"), session));
builds.home = home;
const work = new WorkService(store, config, freeze, builds, keepAwake, aside);
const usage = new UsageService(config);
work.usage = usage;
work.runYe = ye;
const scheduler = new Scheduler(store, config, work, { battery: readBattery, signs: new Signs(store), usage }, aside);
const summaries = new Summaries(store, config, (at, projectId) => work.paused(at) || overBudget(store, config, projectId, at));
const reviews = new ReviewService(store, config, ye, work);
reviews.home = home;
const logos = new Logos();
const decks = new Decks(store, config, freeze, home, logos);
// Opens the freeze when it's due and closes one whose time ran out, and an open freeze's week
// gets its presentation; changes you merged yourself are answered and ones waiting past their
// hours approved; then Timothy may start on his own; a project without a summary, or whose
// central files changed, gets one
const tick = (): void => {
    freeze.tick();
    decks.tick();
    void reviews.tick().then(() => scheduler.tick());
    void summaries.tick();
};
tick();
const ticker = setInterval(tick, 60_000);
// The app passes its own token in; one made here is printed once, for running by hand.
const givenToken = process.env.HEYTIMOTHY_TOKEN;
const token = givenToken ?? randomBytes(32).toString("hex");

const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.HEYTIMOTHY_PORT ?? 0),
    // Talk waits for a thinking model; Bun's default would cut it at 10 s (255 is its maximum).
    idleTimeout: 255,
    fetch: (req) => handle(req, { config, store, freeze, builds, work, aside, summaries, reviews, logos, token, home, runYe: ye, decks }),
});

const shutdown = (): void => {
    clearInterval(ticker);
    server.stop(true);
    store.close();
    process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// As the app's sidecar, the engine must not outlive it: when the app dies, even
// killed, its end of our stdin closes.
if (process.env.HEYTIMOTHY_SIDECAR === "1") {
    process.stdin.on("end", shutdown);
    process.stdin.on("close", shutdown);
    process.stdin.resume();
}

console.log(READY_PREFIX + JSON.stringify(givenToken ? { port: server.port } : { port: server.port, token }));
