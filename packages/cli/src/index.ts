import { watch } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { toAbstract } from "@atogaki/director";
import { listPacks } from "@atogaki/packs";
import { checkPack, compose, listAnimations, locate, preview, render } from "@atogaki/render";
import { Cut, duration, onScreenText, schedule, Size, type Storyboard } from "@atogaki/schema";
import { addToLibrary, detail, recordReel } from "./library.js";
import { examples, guide, newPack } from "./new-pack.js";
import { installPacks, printPacks, removePacks, searchPacks, updatePacks, writePack } from "./packs.js";
import { policyFor, savedStyle } from "./policy.js";
import { allSessions, findSession, planSession, type PlanOptions } from "./sessions.js";
import { approve, isApproved, openProject, textHash, type Project } from "./store.js";
import { update } from "./update.js";

const HELP = `atogaki: turn a coding agent session into a short video

  atogaki                       pick a recent session and make a reel
  atogaki plan [session]        write a storyboard; session is an id, a file, or "latest"
  atogaki preview [storyboard]  open the cut in a browser, reloading on edits
  atogaki review [storyboard]   list every string that will appear on screen
  atogaki render [storyboard]   write the video
  atogaki library add <path...> add videos made earlier; a path is a file or a folder
  atogaki validate [storyboard] check a storyboard edited by hand or by a model
  atogaki animations [pack...]  list the animations of these packs, or of all you have
  atogaki update                get the latest version of Atogaki
  atogaki --version             print the version

Packs
  atogaki pack search [word...] list published packs
  atogaki pack install <name>   install a published pack, or a .tgz file
  atogaki pack list             list the packs you have, and their folders
  atogaki pack update [name]    get newer versions of these packs, or of all you have
  atogaki pack remove <name>    delete an installed pack

Making packs
  atogaki pack new <folder>     start a pack of your own: an animation and a theme
  atogaki pack test [pack]      test a pack; pack is a name or a folder
  atogaki pack build [pack]     put a pack in a .tgz file, in the folder of --out
  atogaki pack guide            print where the guide and the code of your packs are

For pack test
  --animations <id,...>         test only these animations, which is faster
  --size 16:9|1:1               test only this frame shape
  --stills <folder>             save pictures of every animation and of a whole film

Planning
  --cut teaser|standard|deep    length and pacing (default: standard)
  --commit <sha>                only the work behind one commit
  --title <text>                names the output file
  --seed <number>               pick a different mix of animations
  --abstract                    hide all code, names, and text; they are shown unless
                                you ask for this. Works with preview, review, and
                                render too

Style, for plan, preview, and render
  --pack <name>                 the world it plays in, and its animations:
                                core, arcade, blueprint, terminal, any other that
                                you have, or a folder
  --with <pack,...>             let the animations of more packs join in
  --animations <id,...>         choose animations: core/scan, core/*, or !core/scan
  --theme <name>                dawn, night, the theme of any pack, or a JSON file

Rendering
  --size 16:9|1:1               frame shape (default: 16:9)
  --out <file>                  output file; a .gif name makes a GIF
  --fps 30|60                   frames per second
  --mute                        leave out the pack's sounds; GIFs never have any
  --draft                       faster and rougher
  --docker                      identical files on every machine

Review
  --approve <code>              approve the text that "atogaki review" printed the code for

For update
  --check                       only tell whether there is a newer version
  --force                       install the latest release even in place of a checkout
`;

const OPTIONS = {
  cut: { type: "string" },
  commit: { type: "string" },
  title: { type: "string" },
  seed: { type: "string" },
  abstract: { type: "boolean" },
  pack: { type: "string" },
  with: { type: "string", multiple: true },
  animations: { type: "string", multiple: true },
  theme: { type: "string" },
  size: { type: "string" },
  out: { type: "string", short: "o" },
  fps: { type: "string" },
  draft: { type: "boolean" },
  docker: { type: "boolean" },
  mute: { type: "boolean" },
  approve: { type: "string" },
  check: { type: "boolean" },
  force: { type: "boolean" },
  port: { type: "string" },
  stills: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

const say = (text = "") => void process.stdout.write(`${text}\n`);

/** What `sayOnce` has said since the command started. */
const said = new Set<string>();

/** For notes about a storyboard, which one command may open several times. */
function sayOnce(text: string): void {
  if (!said.has(text)) say(text);
  said.add(text);
}

const isInteractive = () => process.stdin.isTTY === true && process.stdout.isTTY === true;

async function ask(question: string): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await prompt.question(question)).trim();
  } finally {
    prompt.close();
  }
}

/** Parses a flag against a fixed list of values. */
function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined {
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) throw new Error(`--${name} must be one of ${allowed.join(", ")}`);
  return value as T;
}

function numberOf(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) throw new Error(`--${name} must be a whole number`);
  return number;
}

/** Splits a flag that takes several values, repeated or joined by commas. */
const listOf = (values: string[] | undefined) => (values ?? []).flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);

/**
 * Applies the style flags on top of what the storyboard says. Paths become
 * absolute, because a storyboard is often rendered from another folder.
 */
function restyle(board: Storyboard, values: Values): Storyboard {
  const [joining, animations] = [listOf(values.with).map((name) => locate(name)), listOf(values.animations)];
  return {
    ...board,
    ...(values.pack ? { pack: locate(values.pack) } : {}),
    ...(values.theme ? { theme: locate(values.theme) } : {}),
    ...(joining.length ? { with: joining } : {}),
    ...(animations.length ? { animations } : {}),
  };
}

function planOptions(values: Values): PlanOptions {
  const cut = oneOf("cut", values.cut, Cut.options);
  const seed = numberOf("seed", values.seed);
  return {
    ...(cut ? { cut } : {}),
    ...(seed === undefined ? {} : { seed }),
    ...(values.title ? { title: values.title } : {}),
    ...(values.commit ? { sha: values.commit } : {}),
    ...(values.abstract ? { abstract: true } : {}),
  };
}

/** Prints a storyboard as a list of its steps. */
function describe(board: Storyboard): void {
  say(`${board.title}  ·  ${board.tier}, score ${board.score}  ·  ${duration(board)} s  ·  ${board.mode}`);
  const slots = schedule(board);
  for (const [index, step] of board.steps.entries()) {
    const who = step.agent === "main" ? " " : "↳";
    say(`  ${(slots[index]?.start ?? 0).toFixed(1).padStart(5)}  ${who} ${step.action.padEnd(7)}${step.spotlight ? "★" : " "} ${detail(step).slice(0, 100)}`);
  }
}

function listText(board: Storyboard): void {
  say(`Everything "${board.title}" will show:`);
  for (const { step, text } of onScreenText(board)) say(`  ${step.padEnd(12)} ${text}`);
}

/**
 * Applies the repo's current policy to a storyboard about to be shown. This
 * runs again at render time because the storyboard may have been edited, or
 * the policy changed, since it was planned.
 */
async function applyPolicy(project: Project, abstract = false): Promise<Storyboard> {
  const policy = await policyFor(project.cwd);
  if (policy.level === "deny") throw new Error(`videos are not allowed here: ${policy.reason}`);
  const mustHide = abstract || policy.level === "abstract" || project.board.mode === "abstract";
  if (!abstract && policy.level === "abstract") sayOnce(`Abstract mode: ${policy.reason}`);
  else if (!abstract && mustHide) sayOnce("This storyboard was planned in abstract mode, so its text is gone. To show the text, plan the session again.");
  return mustHide ? toAbstract(project.board) : project.board;
}

/** Shows all text and records approval. Returns whether it was given. */
async function review(board: Storyboard, code?: string): Promise<boolean> {
  const hash = textHash(board);
  if (code !== undefined) {
    if (code !== hash) throw new Error("that code does not match this storyboard; its text has changed, so review it again");
    await approve(board);
    say("Approved.");
    return true;
  }
  listText(board);
  if (await isApproved(board)) {
    say("Already approved.");
    return true;
  }
  if (!isInteractive()) {
    say(`Not approved. Read the list, then run: atogaki review --approve ${hash}`);
    return false;
  }
  if (board.mode === "public") say("To hide all code, names, and text instead, answer no and run this again with --abstract.");
  const answer = await ask("Is all of this fine to publish? [y/N] ");
  if (!/^y(es)?$/i.test(answer)) return false;
  await approve(board);
  return true;
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "reel";

async function renderProject(project: Project, values: Values): Promise<number> {
  const board = restyle(await applyPolicy(project, values.abstract), values);
  if (!(await isApproved(board)) && !(await review(board))) {
    say("Nothing rendered: the text on screen has to be approved first.");
    return 2;
  }
  const size = oneOf("size", values.size, Size.options) ?? "16:9";
  const output = resolve(values.out ?? `${slug(board.title)}${size === "16:9" ? "" : `-${size.replace(":", "x")}`}.mp4`);
  if (!/\.(mp4|gif)$/.test(output)) throw new Error("--out must end in .mp4 or .gif");
  const format = output.endsWith(".gif") ? "gif" : "mp4";
  const fps = numberOf("fps", values.fps);
  const dir = join(project.dir, `composition-${process.pid}`);
  await compose(board, {
    size,
    dir,
    ...(fps ? { fps } : {}),
    ...(values.mute || format === "gif" ? { mute: true } : {}),
  });
  let shown = -1;
  const started = performance.now();
  try {
    await render(dir, {
      output,
      format,
      ...(fps ? { fps } : {}),
      ...(values.draft ? { quality: "draft" as const } : {}),
      ...(values.docker ? { docker: true } : {}),
      onProgress(percent) {
        if (!process.stdout.isTTY || percent <= shown) return;
        shown = percent;
        process.stdout.write(`\rRendering ${percent}%`);
      },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  if (shown >= 0) process.stdout.write("\r");
  say(`${output}  ·  ${duration(board)} s of video in ${((performance.now() - started) / 1000).toFixed(1)} s`);
  await recordReel(board, output).catch((error: Error) => say(`The video is fine, but it could not be added to the library: ${error.message}`));
  return 0;
}

/** Adds videos made earlier to the library. */
async function library(command: string | undefined, paths: string[], values: Values): Promise<number> {
  if (command !== "add") throw new Error("the only library command is `atogaki library add <path...>`");
  if (paths.length === 0) throw new Error("name the videos or folders to add");
  const { added, skipped } = await addToLibrary(paths, values.pack);
  for (const reel of added) say(`added    ${reel.title}  ·  ${reel.pack ?? "unknown pack"}`);
  for (const { file, reason } of skipped) say(`skipped  ${file}: ${reason}`);
  return added.length === 0 && skipped.length > 0 ? 1 : 0;
}

async function previewProject(project: Project, target: string | undefined, values: Values): Promise<number> {
  const size = oneOf("size", values.size, Size.options) ?? "16:9";
  const dir = join(project.dir, "preview");
  const write = async (current: Project) =>
    compose(restyle(await applyPolicy(current, values.abstract), values), { size, dir, inPlace: true, ...(values.mute ? { mute: true } : {}) });
  await write(project);
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(dirname(project.file), (_event, name) => {
    if (name !== basename(project.file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      openProject(target ?? project.file).then(write).then(
        () => say("Reloaded."),
        (error: Error) => say(error.message),
      );
    }, 150);
  });
  say(`Editing ${project.file} reloads the preview.`);
  const port = numberOf("port", values.port);
  try {
    return await preview(dir, port ? { port } : {});
  } finally {
    watcher.close();
  }
}

/** Lets the user choose among recent sessions. */
async function pick() {
  const recent = (await allSessions()).slice(0, 12);
  if (recent.length === 0) throw new Error("no saved sessions found on this machine");
  for (const [index, ref] of recent.entries()) {
    const when = new Date(ref.updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    say(`${String(index + 1).padStart(3)}  ${(ref.title ?? ref.id).slice(0, 56).padEnd(57)} ${ref.harness.padEnd(12)} ${when}`);
  }
  const ref = recent[Number((await ask("Which session? [1] ")) || "1") - 1];
  if (!ref) throw new Error("no such session in the list");
  return ref;
}

async function plan(target: string | undefined, values: Values): Promise<Project> {
  const ref = target || !isInteractive() ? await findSession(target ?? "latest") : await pick();
  const options = planOptions(values);
  const style = await savedStyle();
  const { project, policy } = await planSession(ref, options, (board) => restyle({ ...board, ...style }, values));
  if (project.board.mode === "abstract" && !values.abstract) sayOnce(`Abstract mode: ${policy.reason}`);
  if (policy.isLost && project.board.mode === "public") sayOnce(`The folder of this session is gone, so Atogaki could not check it for a policy: ${ref.cwd}`);
  describe(project.board);
  say(project.file);
  return project;
}

/** Tests a pack and prints each problem once, however many frames show it. */
async function testPack(name: string, values: Values): Promise<number> {
  const size = oneOf("size", values.size, Size.options);
  const animations = listOf(values.animations);
  const stills = values.stills === undefined ? undefined : resolve(values.stills);
  let errors = 0;
  let warnings = 0;
  await checkPack(name, {
    ...(size ? { sizes: [size] } : {}),
    ...(animations.length ? { animations } : {}),
    ...(stills ? { stills } : {}),
    onCheck({ name: check, findings }) {
      say(`${findings.length === 0 ? "ok  " : "    "} ${check}`);
      const seen = new Set<string>();
      for (const finding of findings) {
        const key = `${finding.code} ${finding.selector ?? ""} ${finding.message}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (finding.severity === "error") errors++;
        else warnings++;
        const where = finding.time === undefined ? "" : ` at ${finding.time} s`;
        say(`       ${finding.severity} ${finding.code}${where}: ${finding.message.split(/: hold it|; see references/)[0]}`);
      }
    },
  });
  say(`${errors} errors, ${warnings} warnings`);
  if (stills) say(`Pictures are in ${stills}`);
  return errors > 0 ? 1 : 0;
}

/** The version of this installation. */
async function version(): Promise<string> {
  const manifest = JSON.parse(await readFile(join(import.meta.dirname, "../package.json"), "utf8")) as { version: string };
  return manifest.version;
}

/** Everything to do with packs: getting them, and making them. */
async function pack(command: string | undefined, targets: string[], values: Values): Promise<number> {
  const [target] = targets;
  switch (command) {
    case "search":
      await searchPacks(targets, say);
      return 0;
    case "install":
      await installPacks(targets, say);
      return 0;
    case "list":
      await printPacks(say);
      return 0;
    case "update":
      await updatePacks(targets, say);
      return 0;
    case "remove":
      await removePacks(targets, say);
      return 0;
    case "build":
      await writePack(target ?? ".", values.out ?? ".", say);
      return 0;
    case "new": {
      if (!target) throw new Error("name the folder for the new pack");
      const { dir, name, files } = await newPack(target);
      say(`Wrote ${name} to ${dir}: ${files.join(", ")}`);
      say(`Test it with: atogaki pack test ${/\s/.test(dir) ? JSON.stringify(dir) : dir} --stills stills`);
      say(`How it all works: ${guide()}`);
      return 0;
    }
    case "test":
      return testPack(target ?? ".", values);
    case "guide":
      say(guide());
      say(`The code of the core pack is in ${examples()}`);
      for (const { name, dir } of await listPacks()) say(`The code of ${name} is in ${dir}`);
      return 0;
    default:
      throw new Error("the pack commands are search, install, list, update, remove, new, test, build, and guide; see atogaki --help");
  }
}

async function run(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: OPTIONS, allowPositionals: true });
  const [command, target] = positionals;
  if (values.version) {
    say(await version());
    return 0;
  }
  if (values.help || command === "help" || (!command && !isInteractive())) {
    say(HELP);
    return 0;
  }
  switch (command) {
    case undefined:
      return renderProject(await plan(undefined, values), values);
    case "plan":
      await plan(target, values);
      return 0;
    case "preview":
      return previewProject(await openProject(target), target, values);
    case "review":
      return (await review(await applyPolicy(await openProject(target), values.abstract), values.approve)) ? 0 : 2;
    case "render":
      return renderProject(await openProject(target), values);
    case "library":
      return library(target, positionals.slice(2), values);
    case "validate":
      describe((await openProject(target)).board);
      return 0;
    case "animations":
      for (const { pack, animations } of await listAnimations(positionals.slice(1))) {
        say(`${pack}`);
        for (const [action, names] of Object.entries(animations)) say(`  ${action.padEnd(8)} ${names.map((name) => `${pack}/${name}`).join("  ")}`);
      }
      return 0;
    case "pack":
      return pack(target, positionals.slice(2), values);
    case "update":
      if (target) throw new Error("update always gets the latest version; for another one, see https://atogaki.dev/install/#update");
      await update({ version: await version(), check: values.check, force: values.force }, say);
      return 0;
    default:
      throw new Error(`unknown command "${command}"; see atogaki --help`);
  }
}

/** Runs the CLI and returns its exit code: 0 done, 1 failed, 2 not approved. */
export async function main(args: string[]): Promise<number> {
  said.clear();
  try {
    return await run(args);
  } catch (error) {
    process.stderr.write(`atogaki: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
