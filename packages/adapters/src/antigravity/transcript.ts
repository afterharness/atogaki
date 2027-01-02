import { stat } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { RawEvent, SessionRef } from "../adapter.js";
import { isObject, millis, pick, readJsonl, type Json } from "../util.js";
import { summaryOf } from "./database.js";
import { callEvents, finishedTask, promptText, rolesIn, taskOf, wholeResult, type Call } from "./tools.js";

/** The folder of a conversation's own files, which has its id, from the path of its transcript. */
const ownFolder = (path: string): string => dirname(dirname(dirname(path)));

const isStep = (row: Json): boolean => typeof row.step_index === "number" && typeof row.type === "string" && typeof row.source === "string";

/**
 * Arguments of a call. Some versions write each as JSON within the JSON, so
 * that a text has quotes of its own.
 */
function argumentsOf(call: Json): Json {
  const input: Json = isObject(call.args) ? call.args : {};
  const texts = Object.values(input).filter((value) => typeof value === "string");
  try {
    const inner = new Map(texts.map((text) => [text, JSON.parse(text)]));
    return Object.fromEntries(Object.entries(input).map(([name, value]) => [name, inner.get(value) ?? value]));
  } catch {
    return input;
  }
}

/** The steps in order. One is written again when it changes, and the last one counts. */
async function readSteps(path: string): Promise<Json[]> {
  const steps = new Map<number, Json>();
  for await (const row of readJsonl(path)) if (isStep(row)) steps.set(row.step_index, row);
  return [...steps.values()].sort((a, b) => a.step_index - b.step_index);
}

/** What came of a call, from the step after it that has the result. */
function resultOf(step: Json | undefined): Partial<Call> {
  if (!step) return {};
  const result = [step.content, step.error].filter((text) => typeof text === "string" && text !== "").join("\n");
  const failed = /^(ERROR|CANCEL|INTERRUPTED)/.test(String(step.status));
  return {
    ...(failed ? { ok: false } : step.status === "DONE" ? { ok: true } : {}),
    ...(failed && /user denied permission/i.test(result) ? { denied: true } : {}),
    result,
    ...(typeof step.exit_code === "number" && taskOf(result) === undefined ? { exit: step.exit_code } : {}),
  };
}

/**
 * Reads a transcript. It does not say which call a result is for, but results
 * come in the order of the calls, before the next reply.
 */
export async function* readTranscript(path: string): AsyncIterable<RawEvent> {
  const steps = await readSteps(path);
  const finished = new Map(steps.flatMap((step) => {
    const found = step.source === "SYSTEM" ? finishedTask(String(step.content)) : undefined;
    return found ? [[found.task, { ...found, t: millis(step.created_at) }]] : [];
  }));
  for (const [at, step] of steps.entries()) {
    const own = { id: `s${step.step_index}`, agent: "main", t: millis(step.created_at) };
    if (step.type === "USER_INPUT" && step.source === "USER_EXPLICIT") {
      const text = promptText(String(step.content ?? ""));
      if (text !== "") yield { ...own, kind: "prompt", text };
    }
    if (step.type !== "PLANNER_RESPONSE") continue;
    if (typeof step.model === "string" && step.model !== "") yield { kind: "meta", model: step.model };
    if (typeof step.thinking === "string" && step.thinking !== "") yield { ...own, id: `${own.id}.think`, kind: "think" };
    if (typeof step.content === "string" && step.content.trim() !== "") yield { ...own, kind: "say", text: step.content.trim() };

    const next = steps.findIndex((other, index) => index > at && ["PLANNER_RESPONSE", "USER_INPUT"].includes(other.type));
    const results = steps.slice(at + 1, next < 0 ? undefined : next).filter((other) => other.source === "MODEL");
    const calls: Json[] = Array.isArray(step.tool_calls) ? step.tool_calls.filter(isObject) : [];
    for (const [index, call] of calls.entries()) {
      const result = results[index];
      const common = { ...own, id: `${own.id}.${index + 1}`, t: millis(result?.created_at) ?? own.t };
      const input = argumentsOf(call);
      const name = String(call.name ?? "unknown");
      const came = resultOf(result);
      if (name === "invoke_subagent" && !came.denied) {
        for (const [count, role] of rolesIn(input).entries()) yield { ...common, id: `${common.id}.${count + 1}`, kind: "agent", op: "spawned", role };
        continue;
      }
      const task = finished.get(taskOf(came.result ?? "") ?? -1);
      const ms = task?.t && common.t ? { ms: Math.max(0, task.t - common.t) } : {};
      const text = wholeResult(ownFolder(path), result?.step_index ?? -1, task?.result ?? came.result ?? "");
      yield* callEvents({ ...came, name, input, result: text }, { ...common, ...ms });
    }
  }
}

/** The folder that commands ran in, as a transcript names no other. */
function folderIn(steps: Json[]): string | undefined {
  for (const step of steps) {
    for (const call of Array.isArray(step.tool_calls) ? step.tool_calls : []) {
      const folder = isObject(call) && call.name === "run_command" ? pick(argumentsOf(call), "Cwd") : "";
      if (folder) return folder;
    }
  }
  return undefined;
}

/** Opens a transcript; null when the file is not one, or a person asked nothing in it. */
export async function openTranscript(path: string): Promise<SessionRef | null> {
  for await (const row of readJsonl(path)) {
    if (!isStep(row)) return null;
    break;
  }
  const steps = await readSteps(path);
  const first = steps.filter((step) => step.type === "USER_INPUT" && step.source === "USER_EXPLICIT").map((step) => promptText(String(step.content ?? ""))).find((text) => text !== "");
  if (!first) return null;
  const folder = ownFolder(path);
  const summary = summaryOf(dirname(dirname(folder)), basename(folder));
  const cwd = summary.cwd ?? folderIn(steps);
  return {
    id: basename(folder),
    harness: "antigravity",
    path,
    ...(cwd ? { cwd } : {}),
    title: summary.title ?? first.split("\n")[0]?.slice(0, 80) ?? "",
    updated: (await stat(path)).mtimeMs,
    // What subagents did is in transcripts of their own, which this one does not name.
    fidelity: { time: true, output: true, hunks: true, agents: false },
  };
}
