import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BuildService } from "../builds.ts";
import { FreezeService } from "../freeze.ts";
import type { EngineDeps } from "../server.ts";
import { SettingsService } from "../settings.ts";
import { Store } from "../store.ts";
import type { YeRunner } from "../ye.ts";

const noYe: YeRunner = async () => ({ ok: false, result: "", error: "No Ye in tests.", turns: 0, inputTokens: 0, outputTokens: 0 });

/** Engine deps over an in-memory store and a fresh settings file holding `central` */
export function testDeps(central: Record<string, unknown> = {}, token = "t", ye: YeRunner = noYe): EngineDeps & { settingsFile: string } {
    const settingsFile = join(mkdtempSync(join(tmpdir(), "heytimothy-settings-")), "settings.json");
    writeFileSync(settingsFile, JSON.stringify(central));
    const store = new Store(":memory:");
    const config = new SettingsService(settingsFile, store);
    return { store, config, freeze: new FreezeService(store, config), builds: new BuildService(store, config, ye), token, settingsFile };
}
