import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineDeps } from "../server.ts";
import { SettingsService } from "../settings.ts";
import { Store } from "../store.ts";

/** Engine deps over an in-memory store and a fresh settings file holding `central` */
export function testDeps(central: Record<string, unknown> = {}, token = "t"): EngineDeps & { settingsFile: string } {
    const settingsFile = join(mkdtempSync(join(tmpdir(), "heytimothy-settings-")), "settings.json");
    writeFileSync(settingsFile, JSON.stringify(central));
    const store = new Store(":memory:");
    return { store, config: new SettingsService(settingsFile, store), token, settingsFile };
}
