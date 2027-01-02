import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import type { Adapter, SessionRef } from "../adapter.js";
import { changedAt } from "../cursor/ide.js";
import { openDatabase, readDatabase, summaryOf } from "./database.js";
import { openTranscript, readTranscript } from "./transcript.js";

/** Where the CLI, the app, the editor, and programs that run the CLI for a person each keep their conversations. */
const appFolders = () => ["antigravity-cli", "antigravity", "antigravity-ide", "antigravity-acp"].map((name) => join(homedir(), ".gemini", name));

const transcriptOf = (app: string, id: string) => join(app, "brain", id, ".system_generated", "logs", "transcript_full.jsonl");

/** The conversations of one app, by the best file there is for each. */
async function findIn(app: string): Promise<{ path: string; updated: number }[]> {
  const files = await readdir(join(app, "conversations")).catch(() => []);
  const databases = files.filter((name) => extname(name) === ".db");
  const transcripts = (await readdir(join(app, "brain")).catch(() => [])).filter((id) => !databases.includes(`${id}.db`) && existsSync(transcriptOf(app, id)) && !summaryOf(app, id).parent);
  const paths = [...databases.map((name) => join(app, "conversations", name)), ...transcripts.map((id) => transcriptOf(app, id))];
  return Promise.all(paths.map(async (path) => ({ path, updated: await changedAt(path) })));
}

/**
 * Google Antigravity: its CLI, which took the place of Gemini CLI, and its
 * apps. All keep a database per conversation, with a message in protobuf for
 * each step. Their format is not published, so this was written from what
 * other projects found out about it, up to version 1.6 of the CLI.
 *
 * Next to it is a transcript in JSONL, which leaves out how long steps took and
 * what edits did. It is read when it is given by path, and for conversations
 * from before there were databases, as their own files are encrypted.
 */
export const antigravity: Adapter = {
  id: "antigravity",
  name: "Antigravity",
  fidelity: { time: true, output: true, hunks: true, agents: true },

  async list() {
    const found = (await Promise.all(appFolders().map(findIn))).flat().sort((a, b) => b.updated - a.updated);
    const refs = await Promise.all(found.slice(0, 200).map(({ path }) => (extname(path) === ".db" ? openDatabase(path) : openTranscript(path))));
    // The apps copied conversations from one another, and the newest copy goes on.
    const byId = new Map<string, SessionRef>();
    for (const ref of refs) if (ref && !byId.has(ref.id)) byId.set(ref.id, ref);
    return [...byId.values()];
  },

  async open(path) {
    if (extname(path) === ".db") return openDatabase(path, { agents: true });
    return extname(path) === ".jsonl" ? openTranscript(path) : null;
  },

  async *read(ref) {
    if (extname(ref.path) === ".db") yield* readDatabase(ref.path);
    else yield* readTranscript(ref.path);
  },
};
