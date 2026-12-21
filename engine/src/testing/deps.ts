import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Aside } from "../aside.ts";
import { BuildService } from "../builds.ts";
import { FreezeService } from "../freeze.ts";
import { Logos } from "../logos.ts";
import { ReviewService } from "../reviews.ts";
import type { EngineDeps } from "../server.ts";
import { SettingsService } from "../settings.ts";
import { Store } from "../store.ts";
import { Summaries } from "../summaries.ts";
import { fetchUsage, UsageService } from "../usage.ts";
import { WorkService } from "../work.ts";
import type { YeRunner } from "../ye.ts";

const noYe: YeRunner = async () => ({ ok: false, result: "", error: "No Ye in tests.", turns: 0, inputTokens: 0, outputTokens: 0 });

/** Engine deps over an in-memory store and a fresh settings file holding `central` */
export function testDeps(
    central: Record<string, unknown> = {},
    token = "t",
    ye: YeRunner = noYe,
    sessionKnown?: (id: string) => boolean,
): EngineDeps & { settingsFile: string } {
    const settingsFile = join(mkdtempSync(join(tmpdir(), "heytimothy-settings-")), "settings.json");
    writeFileSync(settingsFile, JSON.stringify(central));
    const store = new Store(":memory:");
    const config = new SettingsService(settingsFile, store);
    const freeze = new FreezeService(store, config);
    const aside = new Aside(store, config, ye);
    const builds = new BuildService(store, config, ye, aside, sessionKnown);
    const work = new WorkService(store, config, freeze, builds, undefined, aside);
    // dario's usage only from a fake dario a test names; never the real one at the default address
    work.usage = new UsageService(config, "dario" in central ? fetchUsage : async () => null);
    const reviews = new ReviewService(store, config, ye, work);
    // Summaries are held as if paused, so other tests' scripted model replies aren't used up by
    // one; summaries.test.ts makes its own
    return { store, config, freeze, builds, aside, work, reviews, summaries: new Summaries(store, config, () => true), logos: new Logos(), token, settingsFile };
}
