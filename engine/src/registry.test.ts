import { describe, expect, test } from "bun:test";
import { checkValue, SECTIONS, sectionTitle, SETTINGS } from "./config/registry.ts";

// The settings page is built from the registry: sections in order, each setting in one, the
// choices readable. These keep a new entry from breaking it quietly.
describe("registry", () => {
    test("paths and section ids are unique", () => {
        expect(new Set(SETTINGS.map((s) => s.path)).size).toBe(SETTINGS.length);
        expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
    });

    test("every setting sits in a known section, and every section shows something", () => {
        const ids = new Set<string>(SECTIONS.map((s) => s.id));
        for (const s of SETTINGS) expect(ids.has(s.section)).toBe(true);
        for (const section of SECTIONS) expect(SETTINGS.some((s) => s.section === section.id && !s.hidden)).toBe(true);
        expect(sectionTitle("on-his-own")).toBe("Working on his own");
    });

    test("a section's settings come together, in the sections' order", () => {
        const order = SETTINGS.map((s) => SECTIONS.findIndex((x) => x.id === s.section));
        expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    test("working on his own comes first, the connection last", () => {
        expect(SECTIONS[0].id).toBe("on-his-own");
        expect(SECTIONS.at(-1)!.id).toBe("connection");
        expect(SETTINGS[0]!.path).toBe("auto.enabled");
    });

    test("every choice reads as words, for each of its options", () => {
        for (const s of SETTINGS.filter((x) => x.kind === "choice" || x.kind === "effort")) {
            expect(s.optionLabels).toBeDefined();
            for (const o of s.options ?? []) expect(s.optionLabels![o]).toBeString();
        }
    });

    test("units only on numbers, and every default is accepted", () => {
        for (const s of SETTINGS) {
            if (s.unit) expect(s.kind).toBe("number");
            expect(checkValue(s, s.default).ok).toBe(true);
        }
    });
});
