import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { DiffLine } from "@atogaki/schema";
import type { RawEvent, SessionRef } from "../adapter.js";
import { changedAt } from "../cursor/ide.js";
import { bytesOf, messageOf, messagesOf, numberOf, numbersOf, parseFields, textOf, type Field } from "../protobuf.js";
import { withDatabase } from "../sqlite.js";
import { parseObject, splitHunks } from "../util.js";
import { callEvents, finishedTask, promptText, rolesIn, taskOf, wholeResult, type Call } from "./tools.js";

/** Types of steps that are not a tool. */
const PROMPT = 14;
const REPLY = 15;
const SYSTEM_MESSAGE = 101;

/** How a step ended. Other numbers mean that it did not. */
const DONE = 3;
const FAILED = [6, 7, 12];

const bytes = (value: unknown): Uint8Array | undefined => (value instanceof Uint8Array ? value : undefined);

/** Milliseconds from a message that has seconds and nanoseconds, be it a time or how long something took. */
function timeOf(fields: Field[], number: number): number | undefined {
  const time = messageOf(fields, number);
  return time.length === 0 ? undefined : Math.round((numberOf(time, 1) ?? 0) * 1000 + (numberOf(time, 2) ?? 0) / 1e6);
}

/** A number that can be zero, or below it, which takes up all the bits there are. */
function exitOf(fields: Field[], number: number): number | undefined {
  const value = fields.find((field) => field.number === number)?.value;
  return value !== undefined && value > 0x7fffffff ? -1 : value;
}

interface Step {
  index: number;
  type: number;
  status: number;
  about: Field[];
  fields: Field[];
  error: string;
}

/** The text of an error, which has a version for people, for the model, and for itself. */
const errorText = (error: Field[]): string => [1, 9, 2, 3].map((number) => textOf(error, number)).join("\n").trim();

const readSteps = (db: DatabaseSync): Step[] =>
  db
    .prepare("select * from steps order by idx")
    .all()
    .map((row) => {
      const fields = parseFields(bytes(row.step_payload));
      const about = parseFields(bytes(row.metadata));
      return {
        index: Number(row.idx),
        type: Number(row.step_type),
        status: Number(row.status),
        about: about.length > 0 ? about : messageOf(fields, 5),
        fields,
        error: errorText(messageOf(fields, 31)) || errorText(parseFields(bytes(row.error_details))),
      };
    });

/** The model behind each step, by the name that people know it by, or else its id. */
function readModels(db: DatabaseSync): Map<number, string> {
  try {
    return new Map(
      db
        .prepare("select data from gen_metadata order by idx")
        .all()
        .flatMap(({ data }) => {
          const fields = parseFields(bytes(data));
          const chat = messageOf(fields, 1);
          const model = textOf(chat, 21) || textOf(chat, 19);
          return model ? numbersOf(fields, 2).map((step): [number, string] => [step, model]) : [];
        }),
    );
  } catch {
    return new Map();
  }
}

/** Reads the diff that an edit left, which covers all lines from the first change to the last. */
function diffIn(block: Field[]): DiffLine[][] {
  const ops = [" ", "+", "-", " "] as const;
  const lines = messagesOf(messageOf(block, 3), 3).map((line): DiffLine => ({ op: ops[numberOf(line, 2) ?? 0] ?? " ", text: textOf(line, 1).replace(/\r?\n$/, "") }));
  // The end of the last line counts as the start of another one.
  if (lines.at(-1)?.text === "") lines.pop();
  return splitHunks(lines);
}

/** What an edit did to its file, by the three ways that there are to save it. */
function readChange(fields: Field[], type: string | undefined, value: Field[], typed: Field[]): Call["change"] {
  const edit = messageOf(messageOf(messageOf(typed, 10), 2), 1);
  const [created, diff] =
    type === "FileEdit" ? [numberOf(value, 1), messageOf(value, 3)] : edit.length > 0 ? [numberOf(edit, 11), messageOf(edit, 2)] : [numberOf(messageOf(fields, 98), 2), messageOf(messageOf(fields, 98), 4)];
  return diff.length > 0 ? { created: created === 1, hunks: diffIn(diff) } : undefined;
}

/** Whether the last answer to the question if this may be done was no. A question that nobody answered in time is not one. */
function refused(fields: Field[]): boolean {
  const answer = messagesOf(fields, 147)
    .map((asked) => messageOf(asked, 2))
    .filter((response) => bytesOf(response, 21) && !numberOf(response, 24))
    .at(-1);
  return answer !== undefined && !numberOf(messageOf(answer, 21), 1);
}

/**
 * Finds what came of a call. The result says what type it is of, and can be the
 * whole step in the format that older versions have in place of the result.
 */
function readResult({ fields, status, error }: Step): { call: Pick<Call, "ok" | "denied" | "result" | "output" | "exit" | "change">; children: string[] } {
  const result = messageOf(messageOf(fields, 140), 2);
  const payload = messageOf(result, 6);
  const type = textOf(payload, 1).split(/[./]/).at(-1);
  const value = messageOf(payload, 2);
  const typed = type === "Step" ? value : fields;
  const run = messageOf(typed, 28);
  const change = readChange(fields, type, value, typed);

  const ran = type === "RunCommand";
  const timedOut = ran ? numberOf(value, 2) : numberOf(run, 37);
  // Zero is left out of the newer format, where another field says if the code is unknown.
  const exit = timedOut || (ran && numberOf(value, 8)) ? undefined : ran ? (exitOf(value, 1) ?? 0) : exitOf(run, 6);
  const text = textOf(result, 1) || error;
  const output = textOf(messageOf(run, 21), 1) || [4, 5].map((number) => textOf(run, number)).join("\n").trim();
  const started = type === "InvokeSubagent" ? messagesOf(value, 2) : messagesOf(messageOf(typed, 143), 10);
  return {
    call: {
      ...(FAILED.includes(status) || timedOut ? { ok: false } : status === DONE ? { ok: true } : {}),
      ...(refused(fields) || numberOf(run, 14) || (FAILED.includes(status) && /user denied permission/i.test(`${error}\n${text}`)) ? { denied: true } : {}),
      result: text,
      ...(output ? { output } : {}),
      ...(exit === undefined || taskOf(text) !== undefined ? {} : { exit }),
      ...(change ? { change } : {}),
    },
    children: started.map((child) => textOf(child, 1)).filter((id) => /^[\w-]+$/.test(id)),
  };
}

/** Reads a conversation, and those of its subagents where they were started. */
export function readDatabase(path: string, who: { agent: string; parent?: string } = { agent: "main" }, seen = new Set<string>()): RawEvent[] {
  if (seen.has(path) || !existsSync(path)) return [];
  seen.add(path);
  const { steps, models } = withDatabase(path, (db) => ({ steps: readSteps(db), models: readModels(db) }));
  const finished = new Map(
    steps.flatMap((step) => {
      const found = step.type === SYSTEM_MESSAGE ? finishedTask(textOf(messageOf(step.fields, 114), 1)) : undefined;
      return found ? [[found.task, { ...found, t: timeOf(step.about, 1) }]] : [];
    }),
  );
  const prefix = who.agent === "main" ? "" : `${who.agent}.`;
  const folder = join(dirname(dirname(path)), "brain", basename(path, ".db"));
  const events: RawEvent[] = [];
  let last: number | null = null;
  for (const step of steps) {
    const { index, type, about, fields } = step;
    const [started, ended] = [timeOf(about, 32) ?? timeOf(about, 1), timeOf(about, 8)];
    last = (type === REPLY ? timeOf(about, 1) : started) ?? last;
    const own = { id: `${prefix}s${index}`, ...who, t: last };
    if (type === PROMPT) {
      const said = messageOf(fields, 19);
      const text = promptText(textOf(said, 2) || textOf(said, 1));
      // The system starts a turn itself at times, and a subagent's first prompt is from the agent that started it.
      if (text !== "" && who.agent === "main" && ![5, 6].includes(numberOf(about, 3) ?? 0)) events.push({ ...own, kind: "prompt", text });
      continue;
    }
    if (type === REPLY) {
      const reply = messageOf(fields, 20);
      const model = models.get(index);
      if (model) events.push({ kind: "meta", model, agent: who.agent });
      const thought = timeOf(reply, 11);
      if (thought || numberOf(reply, 5) || bytesOf(reply, 3)?.length || bytesOf(reply, 16)?.length) events.push({ ...own, id: `${own.id}.think`, ...(thought ? { ms: thought } : {}), kind: "think" });
      const text = textOf(reply, 1).trim();
      if (text !== "") events.push({ ...own, t: ended ?? last, kind: "say", text });
      continue;
    }
    const asked = [29, 4].map((number) => messageOf(about, number)).find((call) => textOf(call, 2) !== "");
    if (!asked) continue;
    const { call, children } = readResult(step);
    const name = textOf(asked, 2);
    const input = parseObject(textOf(asked, 3));
    if (name === "invoke_subagent" && !call.denied) {
      events.push(...agentEvents(path, own, { roles: rolesIn(input), children, failed: call.ok === false }, seen));
      continue;
    }
    // A command that went on in the background ended when the system said so.
    const task = taskOf(call.result ?? "");
    const end = task === undefined ? undefined : finished.get(task);
    const until = end?.t ?? ended;
    const result = wholeResult(folder, index, end?.result ?? call.result ?? "");
    events.push(...callEvents({ ...call, name, input, result, ...(end ? { output: "" } : {}) }, { ...own, ...(started !== undefined && until !== undefined ? { ms: Math.max(0, until - started) } : {}) }));
  }
  return events;
}

/** The start of each subagent, what it did, and its end. They have conversations of their own, and report when they are done. */
function agentEvents(path: string, own: { id: string; agent: string; parent?: string; t: number | null }, { roles, children, failed }: { roles: string[]; children: string[]; failed: boolean }, seen: Set<string>): RawEvent[] {
  return roles.flatMap((role, at): RawEvent[] => {
    const child = children[at];
    const about = { kind: "agent" as const, role, ...(child ? { child } : {}) };
    const id = at === 0 ? own.id : `${own.id}.${at + 1}`;
    const start: RawEvent = { ...own, ...about, id, op: "spawned" };
    if (failed) return [start, { ...own, ...about, id: `${id}.end`, ok: false, op: "finished" }];
    const inner = child ? readDatabase(join(dirname(path), `${child}.db`), { agent: child, parent: own.agent }, seen) : [];
    const end = Math.max(...inner.map((event) => (event.kind === "meta" ? 0 : (event.t ?? 0) + (event.ms ?? 0))));
    return inner.length === 0 ? [start] : [start, ...inner, { ...own, ...about, id: `${id}.end`, t: end || own.t, ok: true, op: "finished" }];
  });
}

/** What the list of conversations next to them says about one: its title, its folders, and who started it. */
export function summaryOf(app: string, id: string): { title?: string; cwd?: string; parent?: string } {
  try {
    return withDatabase(join(app, "conversation_summaries.db"), (db) => {
      const row = db.prepare("select * from conversation_summaries where conversation_id = ?").get(id) ?? {};
      const title = String(row.title || textOf(parseFields(bytes(row.raw_summary)), 1)).trim();
      const folder = folderOf(/"(file:[^"]+)"/.exec(String(row.workspace_uris))?.[1]);
      return { ...(title ? { title } : {}), ...(folder ? { cwd: folder } : {}), ...(row.parent_conversation_id && !row.battle_id ? { parent: String(row.parent_conversation_id) } : {}) };
    });
  } catch {
    return {};
  }
}

function folderOf(address: string | undefined): string | undefined {
  try {
    return address ? fileURLToPath(address) : undefined;
  } catch {
    return undefined;
  }
}

/** Opens a conversation; null when the file is not one, nothing was asked in it, or an agent started it. */
export async function openDatabase(path: string, { agents = false } = {}): Promise<SessionRef | null> {
  const id = basename(path, ".db");
  // Programs that run the CLI for a person have it write their folder down here.
  const meta = parseObject(await readFile(path.replace(/\.db$/, ".meta"), "utf8").catch(() => ""));
  const updated = await changedAt(path);
  try {
    return withDatabase(path, (db) => {
      const prompts = db.prepare("select step_payload from steps where step_type = ? order by idx limit 20").all(PROMPT);
      const first = prompts.map((row) => messageOf(parseFields(bytes(row.step_payload)), 19)).map((said) => promptText(textOf(said, 2) || textOf(said, 1))).find((text) => text !== "");
      const about = parseFields(bytes(db.prepare("select data from trajectory_metadata_blob").get()?.data));
      // A fork has a parent too, but is a conversation of the person's own.
      const spec = messageOf(about, 8);
      if (!first || (!agents && textOf(about, 5) && spec.length > 0 && !numberOf(spec, 11))) return null;
      const summary = summaryOf(dirname(dirname(path)), id);
      const workspace = messageOf(about, 1);
      const cwd = folderOf(textOf(workspace, 1)) ?? folderOf(textOf(workspace, 2)) ?? folderOf(textOf(about, 7)) ?? (typeof meta.cwd === "string" && meta.cwd ? meta.cwd : summary.cwd);
      return { id, harness: "antigravity", path, ...(cwd ? { cwd } : {}), title: summary.title ?? first.split("\n")[0]?.slice(0, 80) ?? "", updated };
    });
  } catch {
    return null;
  }
}
