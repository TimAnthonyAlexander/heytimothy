import { randomBytes } from "node:crypto";
import { databaseFile, homeDir, settingsFile } from "./paths.ts";
import { handle } from "./server.ts";
import { loadSettings } from "./settings.ts";
import { Store } from "./store.ts";

// The Tauri app reads this line from stdout to learn where to reach the engine.
export const READY_PREFIX = "HEYTIMOTHY_ENGINE_READY ";

const home = homeDir();
const settings = loadSettings(settingsFile(home));
const store = new Store(databaseFile(home));
store.failInterruptedRuns();
// The app passes its own token in; one made here is printed once, for running by hand.
const givenToken = process.env.HEYTIMOTHY_TOKEN;
const token = givenToken ?? randomBytes(32).toString("hex");

const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.HEYTIMOTHY_PORT ?? 0),
    // A thin call through dario can take a while; Bun's default would cut it at 10s.
    idleTimeout: 120,
    fetch: (req) => handle(req, { settings, store, token }),
});

const shutdown = (): void => {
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
