import type { Session } from "@atogaki/schema";
import { findPacks, type Answers, type Choices } from "../src/setup.js";

/** A session with an edit and a test run, and enough else to have something to show. */
export const session = {
  header: { v: 1, harness: "claude-code", session: "s", title: "Fix the flaky limiter", fidelity: { hunks: true, output: true, time: true } },
  events: [
    { kind: "prompt", t: 0, text: "Fix the flaky limiter" },
    { kind: "edit", t: 1000, agent: "main", path: "src/limiter.ts", op: "update", added: 20, removed: 3, hunks: [[{ op: "+", text: "const limit = 3;" }]] },
    { kind: "shell", t: 5000, agent: "main", command: "npm test", class: "test", ok: true, tail: ["1 passed"] },
  ],
} as unknown as Session;

/** What there is to choose from for that session, with two commits. */
export async function choices(more: Partial<Choices> = {}): Promise<Choices> {
  return {
    policy: { level: "public", reason: "no policy says otherwise", blocklist: [] },
    packs: (await findPacks({})).packs,
    works: [
      { name: "s", session },
      { name: "s-3f2c1ab", session, commit: { sha: "3f2c1ab", subject: "feat: hold the limiter when many requests come in at once" } },
      { name: "s-4f2c1ab", session, commit: { sha: "4f2c1ab", subject: "feat: count requests" } },
    ],
    ...more,
  };
}

export const answers = (more: Partial<Answers> = {}): Answers => ({
  abstract: false, sha: null, cut: "standard", title: "", seed: "", pack: "core", theme: null, joining: [], animations: [], open: "none",
  size: "16:9", format: "mp4", fps: null, mute: false, draft: false, docker: false, file: "", ...more,
});
