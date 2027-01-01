import { cpSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { copilot, gemini } from "../src/index.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "atogaki-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true });
});

describe("Gemini CLI", () => {
  const chats = () => join(home, ".gemini", "tmp", "app", "chats");

  beforeEach(() => {
    cpSync(fixture("gemini/tmp"), join(home, ".gemini", "tmp"), { recursive: true });
    vi.stubEnv("GEMINI_CLI_HOME", home);
  });

  test("lists sessions, but not those of subagents", async () => {
    expect((await gemini.list()).map(({ id, cwd }) => `${id} ${cwd}`).sort()).toEqual(["fixture0-gemini /Users/sam/code/app", "fixture1-gemini /Users/sam/code/app"]);
  });

  test("lists a session once that an older version started and a newer one went on with", async () => {
    const stem = join(chats(), "session-2026-01-05T10-00-fixture0");
    writeFileSync(`${stem}.json`, JSON.stringify({ sessionId: "older", projectHash: "x", messages: [] }));
    utimesSync(`${stem}.json`, new Date(), new Date(Date.now() + 60_000));
    expect((await gemini.list()).map(({ id }) => id)).not.toContain("older");
  });

  test("finds the folder of a session without its marker, by the hash or the name of the project", async () => {
    const path = join(chats(), "session-2026-01-05T10-00-fixture0.jsonl");
    const projects = (list: object) => writeFileSync(join(home, ".gemini", "projects.json"), JSON.stringify({ projects: list }));
    rmSync(join(home, ".gemini", "tmp", "app", ".project_root"));
    expect((await gemini.open(path))?.cwd).toBeUndefined();
    projects({ "/Users/sam/code/other": "app", "/Users/sam/code/app": "app-1" });
    expect((await gemini.open(path))?.cwd).toBe("/Users/sam/code/app");
    projects({ "/Users/sam/code/moved": "app" });
    expect((await gemini.open(path))?.cwd).toBe("/Users/sam/code/moved");
  });
});

test("Copilot CLI's sessions are found where it is told to keep them, in both layouts", async () => {
  cpSync(fixture("copilot/session-state"), join(home, "session-state"), { recursive: true });
  const start = { type: "session.start", data: { sessionId: "flat", context: {} } };
  writeFileSync(join(home, "session-state", "flat.jsonl"), JSON.stringify(start));
  vi.stubEnv("COPILOT_HOME", home);
  const refs = new Map((await copilot.list()).map((ref) => [ref.id, ref]));
  expect(refs.get("copilot-fixture")).toMatchObject({ title: "Accept empty input", cwd: "/Users/sam/code/app" });
  expect(refs.get("flat")?.cwd).toBeUndefined();
});
