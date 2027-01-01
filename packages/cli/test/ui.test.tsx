import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { render, renderToString } from "ink";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionRef } from "@atogaki/adapters";
import type { LocalPack } from "@atogaki/packs";
import { sampleBoards } from "@atogaki/render";
import { onScreenText, type PackListing } from "@atogaki/schema";
import { Confirm } from "../src/ui/confirm.js";
import { answers, choices } from "./setup.js";
import { Packs } from "../src/ui/packs.js";
import { ago, matching, Picker } from "../src/ui/picker.js";
import { clock, Progress } from "../src/ui/progress.js";
import { Setup } from "../src/ui/setup.js";
import { compareBoards } from "@atogaki/library";
import { ChangesView, HistoryView, StoryboardView, TextView } from "../src/ui/storyboard.js";
import { isLight, oneLine, visible } from "../src/ui/theme.js";

const KEYS = { up: "\x1b[A", end: "\x1b[F", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D", tab: "\t", enter: "\r", escape: "\x1b", stop: "\x03", backspace: "\x7f" };

const open: (() => void)[] = [];
afterEach(() => open.splice(0).forEach((close) => close()));

/** Shows a screen in a terminal that is not there, of any size, and types into it. */
function show(node: ReactNode, { columns = 100, rows = 30 } = {}) {
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin });
  let frame = "";
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns, rows, write: (chunk: string) => ((frame = chunk), true) });
  const screen = render(node, {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    debug: true, interactive: true, exitOnCtrlC: false, patchConsole: false,
  });
  open.push(() => screen.unmount());
  const text = () => stripVTControlCharacters(frame);
  return {
    text,
    /** Sends a key without waiting for the screen. */
    send: (key: string) => void stdin.write(key),
    /** Types one key after the other, as a person would. */
    async type(...keys: string[]) {
      for (const key of keys) {
        await new Promise((next) => setTimeout(next, 5));
        stdin.write(key);
      }
      // Escape is only taken for a key once nothing has followed it for a moment.
      await new Promise((next) => setTimeout(next, 60));
    },
  };
}

const hour = 3_600_000;
const sessions: SessionRef[] = Array.from({ length: 40 }, (_, index) => ({
  id: `id-${index}`, path: `/s/${index}`, harness: index % 2 ? "codex" : "claude-code", cwd: index < 20 ? "/work/api" : "/work/site",
  title: index === 7 ? "Fix the flaky limiter" : `Session number ${index}`, updated: Date.now() - index * hour,
}));

describe("the session picker", () => {
  it("starts at the newest session, and moves with the arrow keys without leaving the list", async () => {
    for (const [keys, index] of [[[], 0], [[KEYS.up], 0], [[KEYS.down, KEYS.down, KEYS.up], 1], [Array(50).fill(KEYS.down), 39]] as [string[], number][]) {
      const onDone = vi.fn();
      await show(<Picker sessions={sessions} onDone={onDone} />).type(...keys, KEYS.enter);
      expect(onDone.mock.calls).toEqual([[sessions[index]]]);
    }
  });

  it("narrows the list down while typing, and chooses from what is left", async () => {
    const onDone = vi.fn();
    const screen = show(<Picker sessions={sessions} onDone={onDone} />);
    await screen.type(KEYS.down, KEYS.down, ..."flaky api");
    expect(screen.text()).toContain("1 of 40");
    expect(screen.text()).not.toContain("Session number");
    await screen.type(KEYS.enter);
    expect(onDone).toHaveBeenCalledWith(sessions[7]);
  });

  it("does nothing on enter when nothing matches, and gets back with backspace or escape", async () => {
    const onDone = vi.fn();
    const screen = show(<Picker sessions={sessions} onDone={onDone} />);
    await screen.type(..."zq", KEYS.enter, KEYS.down);
    expect(screen.text()).toContain("No session matches that.");
    await screen.type(KEYS.backspace, KEYS.backspace);
    expect(screen.text()).toContain("40 sessions");
    await screen.type("z", KEYS.escape);
    expect(screen.text()).toContain("40 sessions");
    expect(onDone).not.toHaveBeenCalled();
    await screen.type(KEYS.enter);
    expect(onDone).toHaveBeenCalledWith(sessions[0]);
  });

  it("is left with escape or Ctrl+C", async () => {
    for (const key of [KEYS.escape, KEYS.stop]) {
      const onDone = vi.fn();
      await show(<Picker sessions={sessions} onDone={onDone} />).type(key);
      expect(onDone.mock.calls).toEqual([[null]]);
    }
  });

  it("leads to the packs with tab, whatever was typed", async () => {
    const onDone = vi.fn();
    await show(<Picker sessions={sessions} onDone={onDone} />).type("p", KEYS.tab);
    expect(onDone.mock.calls).toEqual([["packs"]]);
  });

  it("fits in a small window", () => {
    for (const [columns, rows] of [[40, 12], [60, 16], [200, 60]] as const) {
      const lines = show(<Picker sessions={sessions} onDone={() => {}} />, { columns, rows }).text().trimEnd().split("\n");
      expect(lines.length).toBeLessThan(rows);
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(columns);
      expect(lines.join("\n")).toContain("› Session number 0");
    }
  });

  it("finds sessions by any of their facts, and says how old they are", () => {
    expect(matching(sessions, "codex site")).toHaveLength(10);
    expect(matching(sessions, "ID-39")).toEqual([sessions[39]]);
    const now = Date.UTC(2026, 5, 15);
    expect([10_000, 5 * 60_000, 3 * hour, 50 * hour].map((age) => ago(now - age, now))).toEqual(["just now", "5 min ago", "3 h ago", "2 d ago"]);
  });
});

describe("the packs", () => {
  const local: LocalPack[] = [
    { name: "arcade", version: "1.0.0", dir: "/a", from: "included", description: "A side scrolling game" },
    { name: "mine", version: "1.0.0", dir: "/m", from: "installed" },
  ];
  const listing = (name: string, version = "1.0.0"): PackListing => ({
    name, version, api: 1, description: `All about ${name}`, author: "Sam", license: "MIT", theme: true, sounds: false, animations: { run: ["a", "b"] },
    sha256: "0".repeat(64), bytes: 1000, archive: "https://example.com/a.tgz", source: "https://example.com",
  });
  const browser = (published: () => Promise<PackListing[]>, window = {}) => {
    const onDone = vi.fn();
    const install = vi.fn(async ({ name, version }: PackListing): Promise<LocalPack> => ({ name, version, dir: "/new", from: "installed" }));
    return { onDone, install, screen: show(<Packs local={local} source={{ published, install }} onDone={onDone} />, window) };
  };

  it("are those of this computer first, and then the published ones, with what can be done with each", async () => {
    const { screen, install } = browser(async () => [listing("arcade", "1.1.0"), listing("graph")]);
    expect(screen.text()).toContain("looking for more…");
    await screen.type();
    expect(screen.text()).toMatch(/› arcade .* update *\n +mine +installed *\n +graph +All about graph +available/);
    expect(screen.text()).toContain("1.0.0, and 1.1.0 is published · by Sam · MIT · 2 animations · colors");
    await screen.type(KEYS.down);
    expect(screen.text()).not.toContain("enter");
    await screen.type(KEYS.enter);
    expect(install).not.toHaveBeenCalled();
    await screen.type(..."graph");
    expect(screen.text()).toContain("enter install");
    await screen.type(KEYS.enter);
    expect(install.mock.calls).toEqual([[listing("graph")]]);
    expect(screen.text()).toMatch(/› graph .* installed/);
    expect(screen.text()).toContain("✓ Installed graph 1.0.0");
    await screen.type(KEYS.enter);
    expect(install).toHaveBeenCalledOnce();
  });

  it("are still there without a network, and after an installation that fails", async () => {
    const offline = browser(async () => { throw new Error("could not reach example.com"); });
    await offline.screen.type();
    expect(offline.screen.text()).toContain("› arcade");
    expect(offline.screen.text()).toContain("! Only the packs on this computer are shown: could not reach example.com");
    const { screen, install } = browser(async () => [listing("graph")]);
    install.mockRejectedValue(new Error("the archive is damaged"));
    await screen.type(KEYS.end, KEYS.enter);
    expect(screen.text()).toContain("! the archive is damaged");
    expect(screen.text()).toMatch(/› graph .* available/);
  });

  it("are left with escape, but not in the middle of an installation, and Ctrl+C always stops", async () => {
    const { screen, install, onDone } = browser(async () => [listing("graph")]);
    let finish = () => {};
    install.mockImplementation(({ name, version }) => new Promise((done) => (finish = () => done({ name, version, dir: "/new", from: "installed" }))));
    await screen.type(KEYS.end, KEYS.enter, KEYS.escape);
    expect(screen.text()).toContain("Installing graph…");
    expect(onDone).not.toHaveBeenCalled();
    finish();
    await screen.type();
    await screen.type(KEYS.escape);
    expect(onDone.mock.calls).toEqual([[false]]);
    const other = browser(() => new Promise(() => {}));
    await other.screen.type(KEYS.stop);
    expect(other.onDone.mock.calls).toEqual([[true]]);
  });

  it("fit in a small window", async () => {
    const long = "could not reach afterharness.github.io: getaddrinfo ENOTFOUND afterharness.github.io";
    for (const [columns, rows] of [[40, 15], [80, 24], [200, 60]] as const) {
      const many = Array.from({ length: 50 }, (_, index) => listing(`a-pack-with-a-long-name-${index}`));
      for (const published of [async () => many, async () => { throw new Error(long); }]) {
        const { screen } = browser(published, { columns, rows });
        await screen.type(KEYS.end);
        const lines = screen.text().trimEnd().split("\n");
        expect(lines.length, `${columns} × ${rows}`).toBeLessThan(rows);
        expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(columns);
        expect(screen.text()).toContain("›");
      }
    }
  });
});

describe("the form", () => {
  const form = async (window = {}, start = {}) => {
    const onDone = vi.fn();
    return { onDone, screen: show(<Setup session="Fix the limiter" choices={await choices()} start={answers(start)} onDone={onDone} />, window) };
  };
  /** Moves from the first row to the one with this name. */
  const goTo = async (screen: ReturnType<typeof show>, label: string) => {
    for (let tries = 0; tries < 20 && !screen.text().includes(`› ${label}`); tries++) await screen.type(KEYS.down);
    expect(screen.text()).toContain(`› ${label}`);
  };

  it("gives the first answers back when nothing is changed, by Enter on every row or straight from the end", async () => {
    for (const keys of [Array(18).fill(KEYS.enter), [KEYS.tab, KEYS.enter], [KEYS.up, KEYS.enter]] as string[][]) {
      const { screen, onDone } = await form();
      await screen.type(...keys);
      expect(onDone.mock.calls).toEqual([[answers()]]);
    }
  });

  it("changes choices with the arrow keys, around the ends too", async () => {
    const { screen, onDone } = await form();
    await screen.type(KEYS.right);
    await goTo(screen, "Shape");
    await screen.type(KEYS.left);
    await screen.type(KEYS.tab, KEYS.enter);
    expect(onDone).toHaveBeenCalledWith(answers({ abstract: true, size: "9:16" }));
  });

  it("has a list to search for the world and the colors, which starts at the one of now", async () => {
    const { screen, onDone } = await form({}, { pack: "arcade" });
    await goTo(screen, "World");
    expect(screen.text()).toMatch(/› World +arcade  space to choose/);
    await screen.type(" ");
    expect(screen.text()).toMatch(/› arcade +A side scrolling game/);
    await screen.type(..."floor plan");
    expect(screen.text()).toContain("1 of 4");
    expect(screen.text()).not.toContain("arcade");
    await screen.type(KEYS.enter);
    expect(screen.text()).toMatch(/› World +blueprint/);
    await goTo(screen, "Colors");
    await screen.type(KEYS.right, KEYS.down, KEYS.down, KEYS.enter, KEYS.tab, KEYS.enter);
    expect(onDone.mock.calls).toEqual([[answers({ pack: "blueprint", theme: "night" })]]);
  });

  it("keeps the world when its list is left with escape, which clears the filter first", async () => {
    const { screen, onDone } = await form();
    await goTo(screen, "World");
    await screen.type(" ", ..."zq", KEYS.enter);
    expect(screen.text()).toContain("Nothing matches that.");
    await screen.type(KEYS.escape);
    await screen.type(KEYS.down);
    expect(screen.text()).toContain("› arcade");
    await screen.type(KEYS.escape);
    expect(screen.text()).toMatch(/› World +core/);
    await screen.type(KEYS.tab, KEYS.enter);
    expect(onDone.mock.calls).toEqual([[answers()]]);
  });

  it("fits any number of packs in a small window", async () => {
    const all = await choices();
    const packs = [...all.packs, ...Array.from({ length: 60 }, (_, index) => ({ name: `pack-${index}`, ref: { ...all.packs[1]!.ref, id: `pack-${index}` } }))];
    for (const [columns, rows] of [[40, 14], [80, 24]] as const) {
      const screen = show(<Setup session="Fix the limiter" choices={{ ...all, packs }} start={answers()} onDone={() => {}} />, { columns, rows });
      await goTo(screen, "World");
      await screen.type(" ", ...Array(40).fill(KEYS.down));
      const lines = screen.text().trimEnd().split("\n");
      expect(lines.length).toBeLessThan(rows);
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(columns);
      expect(screen.text()).toContain("› pack-36");
    }
  });

  it("takes text on the rows that want it, however fast it comes, and clears it with escape before it leaves", async () => {
    const { screen, onDone } = await form();
    await goTo(screen, "File");
    for (const key of "~/reel.gifs") screen.send(key);
    await screen.type(KEYS.backspace);
    expect(screen.text()).toContain("~/reel.gif▏");
    expect(screen.text()).toMatch(/Format +GIF/);
    expect(screen.text()).not.toContain("Sound");
    await screen.type(KEYS.escape);
    expect(screen.text()).not.toContain("~/reel");
    expect(onDone).not.toHaveBeenCalled();
    await screen.type(KEYS.escape);
    expect(onDone.mock.calls).toEqual([["back"]]);
  });

  it("turns animations and packs on and off in a list of their own", async () => {
    const { screen, onDone } = await form();
    await goTo(screen, "Joining in");
    await screen.type(" ", " ", " ", KEYS.down, " ", KEYS.enter);
    expect(screen.text()).toMatch(/› Joining in +blueprint  space to choose/);
    await goTo(screen, "Animations");
    await screen.type(" ", KEYS.down, " ", KEYS.enter, KEYS.tab, KEYS.enter);
    expect(onDone).toHaveBeenCalledWith(answers({ joining: ["blueprint"], animations: [expect.stringMatching(/^!core\//)] }));
  });

  it("has a list of cold opens, each with what it looks like", async () => {
    const { screen, onDone } = await form();
    await goTo(screen, "Cold open");
    expect(screen.text()).toMatch(/› Cold open +off/);
    await screen.type(" ");
    expect(screen.text()).toMatch(/core\/searchlights +Two searchlights hunt/);
    await screen.type(..."skyline", KEYS.enter, KEYS.tab, KEYS.enter);
    expect(onDone.mock.calls).toEqual([[answers({ open: "core/skyline" })]]);
  });

  it("stops with Ctrl+C, from a list too", async () => {
    for (const label of ["Text", "World", "Animations"]) {
      const { screen, onDone } = await form();
      await goTo(screen, label);
      await screen.type(" ", KEYS.stop);
      expect(onDone.mock.calls).toEqual([[null]]);
    }
  });

  it("fits in a small window, with the chosen row in view", async () => {
    for (const [columns, rows] of [[40, 14], [80, 24], [200, 60]] as const) {
      const { screen } = await form({ columns, rows });
      for (const label of ["Text", "Part", "World", "Animations", "File", "Continue"]) {
        await goTo(screen, label);
        const lines = screen.text().trimEnd().split("\n");
        expect(lines.length, `${label} at ${columns} × ${rows}`).toBeLessThan(rows);
        expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(columns);
      }
    }
  }, 20_000);
});

describe("the approval", () => {
  it("is only given with the letter y", async () => {
    const answers: [string, (boolean | null)[]][] = [
      ["y", [true]], ["Y", [true]], ["n", [false]], [KEYS.enter, [false]], [KEYS.escape, [false]], [KEYS.stop, [null]],
      [" ", []], ["yes", []], ["x", []], [KEYS.down, []],
    ];
    for (const [key, expected] of answers) {
      const onDone = vi.fn();
      await show(<Confirm canHide onDone={onDone} />).type(key);
      expect(onDone.mock.calls.flat(), JSON.stringify(key)).toEqual(expected);
    }
  });

  it("tells how to hide the text, unless it is hidden already", () => {
    const text = (canHide: boolean) => show(<Confirm canHide={canHide} onDone={() => {}} />).text();
    expect(text(true)).toContain("--abstract");
    expect(text(false)).not.toContain("--abstract");
  });

  it("comes after every string in full, however narrow the window", () => {
    const bare = (text: string) => text.replace(/[\s│]/g, "");
    const board = sampleBoards("core").full;
    for (const columns of [30, 80, 200]) {
      const shown = bare(stripVTControlCharacters(renderToString(<TextView board={board} />, { columns })));
      for (const { text } of onScreenText(board)) expect(shown).toContain(bare(text));
    }
  });

  it("shows what a text would use to hide something", () => {
    expect(visible("a\x1b[8mb\x1b[0m")).toBe("a␛[8mb␛[0m");
    expect(visible("a\u202eb\u009bc\r\nd\te")).toBe("a<U+202E>b<U+009B>c\nd  e");
    expect(oneLine(" a\n b\t c ")).toBe("a b c");
    const board = structuredClone(sampleBoards("core").full);
    (board.steps[0]!.data as { text: string }).text = "fine \x1b[8msecret\x1b[0m";
    expect(renderToString(<TextView board={board} />)).toContain("␛[8msecret");
  });
});

describe("the storyboard", () => {
  it("has a line for every step, and never more than the window is wide", () => {
    const board = sampleBoards("core").full;
    for (const columns of [40, 80, 160]) {
      const lines = stripVTControlCharacters(renderToString(<StoryboardView board={board} width={columns} />, { columns })).split("\n");
      expect(lines.filter((line) => /^ +\d+\.\d /.test(line))).toHaveLength(board.steps.length);
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(columns);
    }
    const wide = stripVTControlCharacters(renderToString(<StoryboardView board={board} width={100} />, { columns: 100 }));
    expect(wide).toMatch(/run +✗ failed pnpm test/);
    expect(wide).toMatch(/edit +★ src\/limiter\.ts {2}\+1 −1/);
  });
});

describe("progress", () => {
  it("fills up, and fits in a small window", () => {
    const bar = (percent: number, columns = 100) => show(<Progress percent={percent} />, { columns }).text().trimEnd();
    expect(bar(0)).not.toContain("━");
    expect(bar(50)).toContain(`${"━".repeat(20)}${"─".repeat(20)}   50%  0:00`);
    expect(bar(100)).not.toContain("─");
    expect(bar(42.6, 40).length).toBeLessThanOrEqual(40);
    expect(clock(125_900)).toBe("2:05");
  });
});

describe("colors", () => {
  it("are left out with NO_COLOR, and darker on a light background", async () => {
    vi.stubEnv("NO_COLOR", "1");
    vi.resetModules();
    try {
      expect(await import("../src/ui/theme.js")).toMatchObject({ colors: {}, logo: {} });
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
    expect([undefined, "15;0", "0;15", "0;default;7"].map((setting) => isLight(setting ?? ""))).toEqual([false, false, true, true]);
  });
});

describe("the history", () => {
  it("has a line for every version and change, and never more than the window is wide", () => {
    const board = sampleBoards("core").full;
    const other = { ...board, pack: "/my/packs/dusk", steps: board.steps.slice(1).map((step) => ({ ...step, seconds: step.seconds + 1 })) };
    const version = { v: 1 as const, created: "2026-01-01T10:00:00.000Z", isCurrent: false, board };
    const entries = [{ ...version, number: 1, reason: "planned" as const }, { number: 2, problem: "it is\nbroken" }, { ...version, number: 3, reason: "edited" as const, from: 1, isCurrent: true, board: other }];
    const changes = compareBoards(board, other);
    for (const columns of [50, 100]) {
      const linesOf = (node: ReactNode) => stripVTControlCharacters(renderToString(node, { columns })).trim().split("\n");
      const lines = linesOf(<HistoryView entries={entries} />);
      expect(lines).toHaveLength(3);
      if (columns === 100) expect(lines[2]).toMatch(/3 .* edited from 1 .* dusk .*current/);
      const list = linesOf(<ChangesView changes={changes} />);
      expect(list).toHaveLength(changes.steps.length + 1);
      for (const line of [...lines, ...list]) expect(line.length).toBeLessThanOrEqual(columns);
    }
  });
});
