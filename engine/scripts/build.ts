// Compiles the engine into the binary Tauri ships as its sidecar. Tauri looks for
// `binaries/engine-<target triple>` next to its config.
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const triple = (await Bun.$`rustc --print host-tuple`.text()).trim();
const outDir = join(import.meta.dir, "..", "..", "app", "src-tauri", "binaries");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, `engine-${triple}`);

const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "..", "src", "main.ts")],
    compile: { outfile },
    minify: true,
});
if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
}
console.log(`engine → ${outfile}`);
