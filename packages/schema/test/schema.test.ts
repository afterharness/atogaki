import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { THEMES } from "@atogaki/stage";
import { formatSession, jsonSchemas, PACK_API, PackName, parsePackManifest, parseSession, parseStoryboard, parseTheme, seedsOf, SessionEvent, type Session } from "@atogaki/schema";

const session: Session = {
  header: {
    v: 1,
    harness: "test",
    fidelity: { time: true, output: true, hunks: true, agents: false },
  },
  events: [{ id: "1", agent: "main", t: 0, kind: "prompt", text: "Hi\nthere" }],
};

test("sessions survive a round trip", () => {
  expect(parseSession(formatSession(session))).toEqual(session);
});

test("a bad line is named", () => {
  expect(() => parseSession(formatSession(session) + '{"kind":"nope"}')).toThrow(/line 3/);
});

test("thinking text cannot be represented", () => {
  const result = SessionEvent.safeParse({ id: "1", agent: "main", t: 0, kind: "think", text: "x" });
  expect(result.success).toBe(false);
});

/** Run with UPDATE_SCHEMAS=1 to rewrite the published files after a change. */
test("published JSON Schemas match the types", () => {
  for (const [name, schema] of Object.entries(jsonSchemas())) {
    const file = new URL(`../json/${name}`, import.meta.url);
    const text = JSON.stringify(schema, null, 2) + "\n";
    if (process.env.UPDATE_SCHEMAS) writeFileSync(file, text);
    expect(readFileSync(file, "utf8")).toBe(text);
  }
});

test("a theme with a missing color, a color that is none, or no font file is refused", () => {
  const theme = JSON.parse(JSON.stringify(THEMES.dawn));
  const without = (change: (copy: any) => void) => {
    const copy = structuredClone(theme);
    change(copy);
    return () => parseTheme(JSON.stringify(copy));
  };
  expect(without(() => {})()).toEqual(theme);
  expect(without((copy) => delete copy.colors.look)).toThrow(/colors\.look/);
  expect(without((copy) => (copy.colors.good = "green"))).toThrow(/colors\.good/);
  expect(without((copy) => (copy.fonts.display = "Silkscreen"))).toThrow(/no file for the font "Silkscreen"/);
});

test("a pack's manifest has to bring something, and has no unknown parts", () => {
  expect(parsePackManifest({ theme: "theme.json" })).toEqual({ api: PACK_API, theme: "theme.json", animations: {}, openings: {} });
  expect(() => parsePackManifest({})).toThrow(/needs an entry, a theme, or sounds/);
  expect(() => parsePackManifest({ entry: "index.js", sound: "sounds.json" })).toThrow(/sound/);
  expect(() => parsePackManifest({ entry: "index.js", animations: { reads: ["scan"] } })).toThrow(/reads/);
  expect(() => parsePackManifest({ theme: "theme.json", animations: { read: ["scan"] } })).toThrow(/no entry/);
  expect(parsePackManifest({ entry: "index.js", openings: { flash: "A flash" } }).openings).toEqual({ flash: "A flash" });
  expect(() => parsePackManifest({ theme: "theme.json", openings: { flash: "A flash" } })).toThrow(/no entry that could hold these openings/);
});

test("a pack for another version of the API says so, whatever else is new in it", () => {
  expect(() => parsePackManifest({ api: PACK_API + 1, scenes: [] })).toThrow(/newer Atogaki.*update Atogaki/);
  expect(parsePackManifest({ api: 1, theme: "theme.json" }).api).toBe(1);
  expect(() => parsePackManifest({ api: "1", theme: "theme.json" })).toThrow(/api/);
});

test("a published pack has a plain name that is not taken by Atogaki", () => {
  for (const name of ["arcade", "deep-sea", "8bit"]) expect(PackName.safeParse(name).success).toBe(true);
  for (const name of ["core", "night", "Arcade", "a--b", "-a", "../up", "@me/pack", ""]) expect(PackName.safeParse(name).success).toBe(false);
});

test("steps are seeded by their id, which in a new storyboard is their place", () => {
  const folder = new URL("../../../examples/", import.meta.url);
  for (const name of readdirSync(folder)) {
    const { steps } = parseStoryboard(readFileSync(new URL(name, folder), "utf8"));
    expect(seedsOf(steps)).toEqual(steps.map((_, index) => index));
  }
  const others = seedsOf(["a", "b", "s", "s1-1", "", "s1", "s1", "s1"].map((id) => ({ id })));
  expect(new Set(others).size).toBe(others.length);
  for (const seed of others) expect(Number.isSafeInteger(seed) && seed >= 0).toBe(true);
});
