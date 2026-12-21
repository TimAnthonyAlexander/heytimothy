// Battery and staying awake, macOS only; elsewhere both quietly do nothing.

export interface Battery {
    readonly onPower: boolean;
    // null: no battery (a desktop Mac)
    readonly percent: number | null;
}

/** What `pmset -g batt` says; null when it says nothing useful */
export function parsePmset(out: string): Battery | null {
    const source = out.match(/drawing from '([^']+)'/)?.[1];
    if (!source) return null;
    const percent = out.match(/\t(\d+)%;/)?.[1];
    return { onPower: source !== "Battery Power", percent: percent === undefined ? null : Number(percent) };
}

const BATTERY_TTL_MS = 30_000;
let cached: { readonly at: number; readonly value: Battery | null } | null = null;

export async function readBattery(): Promise<Battery | null> {
    if (process.platform !== "darwin") return null;
    if (cached && Date.now() - cached.at < BATTERY_TTL_MS) return cached.value;
    let value: Battery | null = null;
    try {
        const proc = Bun.spawn(["pmset", "-g", "batt"], { stdout: "pipe", stderr: "ignore" });
        value = parsePmset(await new Response(proc.stdout).text());
    } catch {
        // No pmset: treated as plugged in
    }
    cached = { at: Date.now(), value };
    return value;
}

/** Keeps the Mac from sleeping until the returned function is called, or the engine exits */
export function keepAwake(): () => void {
    if (process.platform !== "darwin") return () => {};
    try {
        const proc = Bun.spawn(["caffeinate", "-i", "-w", String(process.pid)], { stdout: "ignore", stderr: "ignore" });
        return () => proc.kill();
    } catch {
        return () => {};
    }
}
