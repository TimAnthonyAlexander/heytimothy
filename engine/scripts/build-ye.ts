// Builds Ye from its source (~/ye, or YE_SRC) into the binary Tauri ships beside the
// engine: `binaries/ye-<target triple>`. The app runs this Ye for builds, in a home of
// its own (YE_HOME), so the user's own Ye is never touched.
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const BUN_TARGETS: Record<string, string> = {
    "aarch64-apple-darwin": "bun-darwin-arm64",
    "x86_64-apple-darwin": "bun-darwin-x64",
    "x86_64-unknown-linux-gnu": "bun-linux-x64",
    "aarch64-unknown-linux-gnu": "bun-linux-arm64",
    "x86_64-pc-windows-msvc": "bun-windows-x64",
};

const src = process.env.YE_SRC ?? join(homedir(), "ye");
if (!existsSync(join(src, "scripts", "build.ts"))) {
    console.error(`No Ye source at ${src} (set YE_SRC).`);
    process.exit(1);
}
const triple = (await Bun.$`rustc --print host-tuple`.text()).trim();
const target = BUN_TARGETS[triple];
if (!target) {
    console.error(`No Bun target for ${triple}.`);
    process.exit(1);
}
const outDir = join(import.meta.dir, "..", "..", "app", "src-tauri", "binaries");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, `ye-${triple}${triple.includes("windows") ? ".exe" : ""}`);
// Dev runs skip the slow rebuild when a Ye is already there
if (process.argv.includes("--if-missing") && existsSync(outfile)) process.exit(0);

await Bun.$`bun scripts/build.ts ${target} ${outfile}`.cwd(src);
console.log(`ye → ${outfile}`);
