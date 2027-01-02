import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { copilot } from "../src/index.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "atogaki-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true });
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
