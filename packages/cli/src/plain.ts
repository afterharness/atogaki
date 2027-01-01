import { createInterface } from "node:readline/promises";
import { openOf } from "@atogaki/director";
import { detail } from "@atogaki/library";
import { duration, onScreenText, schedule } from "@atogaki/schema";
import { inWords, lookOf, type Output } from "./output.js";

const say = (text = "") => void process.stdout.write(`${text}\n`);

async function ask(question: string): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await prompt.question(question)).trim();
  } finally {
    prompt.close();
  }
}

/**
 * Plain lines, for pipes, logs, coding agents, and terminals that can do no
 * more. Programs read them, and the agent skill says what to look for, so they
 * do not change along with what people see.
 */
export const plain: Output = {
  line: say,
  done: say,
  note: say,
  next: (purpose, command) => say(`${purpose}: ${command}`),
  error: (message) => void process.stderr.write(`atogaki: ${message}\n`),
  help: say,

  storyboard(board) {
    say(`${board.title}  ·  ${board.tier}, score ${board.score}  ·  ${duration(board)} s  ·  ${board.mode}`);
    const slots = schedule(board);
    if (board.open) say(`    0.0    open     ${openOf(board)}`);
    for (const [index, step] of board.steps.entries()) {
      const who = step.agent === "main" ? " " : "↳";
      say(`  ${(slots[index]?.start ?? 0).toFixed(1).padStart(5)}  ${who} ${step.action.padEnd(7)}${step.spotlight ? "★" : " "} ${detail(step).slice(0, 100)}`);
    }
  },

  text(board) {
    say(`Everything "${board.title}" will show:`);
    for (const { step, text } of onScreenText(board)) say(`  ${step.padEnd(12)} ${text}`);
  },

  history(entries) {
    for (const entry of entries) {
      const number = String(entry.number).padStart(3);
      if ("problem" in entry) say(`${number}  cannot be read: ${entry.problem.split("\n")[0]}`);
      else say(`${number}  ${entry.created}  ${`${entry.reason}${entry.from ? ` from ${entry.from}` : ""}`.padEnd(16)}  ${`${duration(entry.board)} s`.padEnd(9)} ${lookOf(entry.board)}${entry.isCurrent ? "  ·  current" : ""}`);
    }
  },

  changes({ steps, film }) {
    const signs = { added: "+", removed: "-", changed: "~" };
    for (const { part, from, to } of film) say(`${part}: ${from ?? "none"} -> ${to ?? "none"}`);
    for (const step of steps) {
      const words = inWords(step);
      say(`${signs[step.kind]} ${String(step.place).padStart(3)}  ${step.action.padEnd(7)} ${step.text.slice(0, 80)}${words ? `  ·  ${words}` : ""}`);
    }
    if (steps.length + film.length === 0) say("No changes.");
  },

  added({ added, skipped }) {
    for (const reel of added) say(`added    ${reel.title}  ·  ${reel.pack ?? "unknown pack"}`);
    for (const { file, reason } of skipped) say(`skipped  ${file}: ${reason}`);
  },

  published(packs) {
    const width = Math.max(0, ...packs.map(({ pack }) => pack.name.length));
    for (const { pack, have } of packs) {
      say(`${pack.name.padEnd(width)}  ${pack.description}`);
      say(`${" ".repeat(width)}  ${pack.version} by ${pack.author}, ${pack.license}${have ? `  ·  ${have}` : ""}`);
    }
  },

  packs(packs) {
    const width = Math.max(4, ...packs.map((pack) => pack.name.length));
    say(`${"core".padEnd(width)}  part of Atogaki`);
    for (const pack of packs) say(`${pack.name.padEnd(width)}  ${pack.version}  ${pack.from}  ${pack.dir}`);
  },

  available(packs) {
    const width = Math.max(4, ...packs.map((pack) => pack.name.length));
    for (const pack of packs) say(`${pack.name.padEnd(width)}  ${pack.version}  available  ${pack.description}`);
  },

  animations(packs) {
    for (const { pack, animations } of packs) {
      say(`${pack}`);
      for (const [action, names] of Object.entries(animations)) say(`  ${action.padEnd(8)} ${names.map((name) => `${pack}/${name}`).join("  ")}`);
    }
  },

  check({ name, findings }) {
    say(`${findings.length === 0 ? "ok  " : "    "} ${name}`);
    for (const { severity, code, time, message } of findings) say(`       ${severity} ${code}${time === undefined ? "" : ` at ${time} s`}: ${message}`);
  },

  checked: (errors, warnings) => say(`${errors} errors, ${warnings} warnings`),

  rendered: ({ file, seconds, took }) => say(`${file}  ·  ${seconds} s of video in ${(took / 1000).toFixed(1)} s`),

  async wait(text, work) {
    if (process.stdout.isTTY) say(text);
    return work();
  },

  async progress(work) {
    let shown = -1;
    try {
      return await work((percent) => {
        if (!process.stdout.isTTY || percent <= shown) return;
        shown = percent;
        process.stdout.write(`\rRendering ${percent}%`);
      });
    } finally {
      if (shown >= 0) process.stdout.write("\r");
    }
  },

  async choose(sessions) {
    const recent = sessions.slice(0, 12);
    for (const [index, ref] of recent.entries()) {
      const when = new Date(ref.updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      say(`${String(index + 1).padStart(3)}  ${(ref.title ?? ref.id).slice(0, 56).padEnd(57)} ${ref.harness.padEnd(12)} ${when}`);
    }
    const ref = recent[Number((await ask("Which session? [1] ")) || "1") - 1];
    if (!ref) throw new Error("no such session in the list");
    return ref;
  },

  async browse() {
    say("This terminal cannot show a list to choose from; see: atogaki pack list");
  },

  // A terminal that can only do lines has no form. The options do the same, so it goes by those.
  async setup(_session, _choices, start) {
    say("Options such as --pack, --size, and --abstract decide what the video is like; see atogaki --help.");
    return start;
  },

  async confirm({ canHide }) {
    if (canHide) say("To hide all code, names, and text instead, answer no and run this again with --abstract.");
    return /^y(es)?$/i.test(await ask("Is all of this fine to publish? [y/N] "));
  },
};
