import { watch } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { hasBlockedName } from "@atogaki/adapters";
import { toAbstract } from "@atogaki/director";
import { Catalog, compareBoards, home, type Reel } from "@atogaki/library";
import { listPacks } from "@atogaki/packs";
import { checkPack, checkPatterns, compose, listAnimations, locate, preview, render } from "@atogaki/render";
import { Cut, duration, harnessName, onScreenText, Size, type Storyboard } from "@atogaki/schema";
import { addToLibrary, recordReel } from "./library.js";
import { examples, guide, newPack } from "./new-pack.js";
import { Cancelled, isInteractive, openOutput, type Output } from "./output.js";
import { browsePacks, installPacks, printPacks, removePacks, searchPacks, updatePacks, writePack } from "./packs.js";
import { policyFor, savedStyle, type Style } from "./policy.js";
import { allSessions, commitWork, findSession, openSession, planWork, wholeSession, type Opened } from "./sessions.js";
import { destination, fileName, findChoices, findPacks, findTheme, formatOf, outline, planOf, styleOf, workOf, type Answers, type Format } from "./setup.js";
import { approve, findProject, isApproved, keepEdits, nameOf, openProject, projects, textHash, type Project } from "./store.js";
import { update } from "./update.js";

const HELP = `atogaki: turn a coding agent session into a short video

  atogaki                       pick a session, choose what its video is like, and
                                render it; options given with it are filled in
  atogaki plan [session]        write a storyboard; session is an id, a file, or "latest"
  atogaki preview [storyboard]  open the cut in a browser, reloading on edits
  atogaki review [storyboard]   list every string that will appear on screen
  atogaki render [storyboard]   write the video
  atogaki history [storyboard]  list the versions of a storyboard; --diff compares two
  atogaki restore <version>     go back to a version, and keep what is there now; add a
                                storyboard to do it for another one than the last
  atogaki restore <video>       go back to the storyboard of a video you rendered
  atogaki library add <path...> add videos made earlier; a path is a file or a folder
  atogaki validate [storyboard] check a storyboard edited by hand or by a model
  atogaki animations [pack...]  list the animations of these packs, or of all you have
  atogaki update                get the latest version of Atogaki
  atogaki --version             print the version

Packs
  atogaki pack                  look through your packs and the published ones, and
                                install them; Tab does the same in the list of sessions
  atogaki pack search [word...] list published packs
  atogaki pack install <name>   install a published pack, or a .tgz file
  atogaki pack list             list the packs you have, and their folders, and then
                                the published ones that you could install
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

History
  --diff <number,number>        show what changed between two versions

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
  diff: { type: "string" },
  check: { type: "boolean" },
  force: { type: "boolean" },
  port: { type: "string" },
  stills: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

/** The notes that were given since the command started. */
const noted = new Set<string>();

/** For notes about a storyboard, which one command may open several times. */
function noteOnce(out: Output, text: string): void {
  if (!noted.has(text)) out.note(text);
  noted.add(text);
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
function restyle<T extends Partial<Style>>(board: T, values: Values): T {
  const [joining, animations] = [listOf(values.with).map((name) => locate(name)), listOf(values.animations)];
  return {
    ...board,
    ...(values.pack ? { pack: locate(values.pack) } : {}),
    ...(values.theme ? { theme: locate(values.theme) } : {}),
    ...(joining.length ? { with: joining } : {}),
    ...(animations.length ? { animations } : {}),
  };
}

function planOptions(values: Values) {
  const cut = oneOf("cut", values.cut, Cut.options);
  const seed = numberOf("seed", values.seed);
  return {
    ...(cut ? { cut } : {}),
    ...(seed === undefined ? {} : { seed }),
    ...(values.title ? { title: values.title } : {}),
    ...(values.abstract ? { abstract: true } : {}),
  };
}

/**
 * Applies the repo's current policy to a storyboard about to be shown. This
 * runs again at render time because the storyboard may have been edited, or
 * the policy changed, since it was planned.
 */
async function applyPolicy(project: Project, out: Output, abstract = false): Promise<Storyboard> {
  const policy = await policyFor(project.cwd);
  if (policy.level === "deny") throw new Error(`videos are not allowed here: ${policy.reason}`);
  const mustHide = abstract || policy.level === "abstract" || project.board.mode === "abstract";
  if (!abstract && policy.level === "abstract") noteOnce(out, `Abstract mode: ${policy.reason}`);
  else if (!abstract && mustHide) noteOnce(out, "This storyboard was planned in abstract mode, so its text is gone. To show the text, plan the session again.");
  return mustHide ? toAbstract(project.board) : project.board;
}

/** Opens a storyboard and saves what was edited in it. Checking a storyboard still works when that does not. */
async function openEdited(target: string | undefined, out: Output): Promise<Project> {
  const project = await openProject(target);
  await keepEdits(project).catch((error: Error) => noteOnce(out, `This storyboard could not be added to its history: ${error.message}`));
  return project;
}

/** Shows all text and records approval. Returns whether it was given. */
async function review(board: Storyboard, out: Output, code?: string): Promise<boolean> {
  const hash = textHash(board);
  if (code !== undefined) {
    if (code !== hash) throw new Error("that code does not match this storyboard; its text has changed, so review it again");
    await approve(board);
    out.done("Approved.");
    return true;
  }
  out.text(board);
  if (await isApproved(board)) {
    out.done("Already approved.");
    return true;
  }
  if (!isInteractive()) {
    out.next("Not approved. Read the list, then run", `atogaki review --approve ${hash}`);
    return false;
  }
  if (!(await out.confirm({ canHide: board.mode === "public" }))) return false;
  await approve(board);
  return true;
}

/** How to render, once the options or the form have said so. */
interface RenderSettings {
  size: Size;
  format: Format;
  /** Named after the title when it is left out. */
  output?: string | undefined;
  fps?: number | undefined;
  mute?: boolean | undefined;
  draft?: boolean | undefined;
  docker?: boolean | undefined;
}

/** @throws when an option has a value that it cannot have. */
function renderSettings(values: Values): RenderSettings {
  const format = values.out === undefined ? "mp4" : formatOf(values.out);
  if (!format) throw new Error("--out must end in .mp4 or .gif");
  return {
    size: oneOf("size", values.size, Size.options) ?? "16:9",
    format,
    output: values.out === undefined ? undefined : resolve(values.out),
    fps: numberOf("fps", values.fps),
    mute: values.mute,
    draft: values.draft,
    docker: values.docker,
  };
}

/** Saves a storyboard as it was drawn, and what it was drawn from. */
async function keepRendered(project: Project, board: Storyboard): Promise<Reel["storyboard"]> {
  const { number: from } = await keepEdits(project);
  const { number: version } = await projects().save(nameOf(project), board, "rendered", from);
  return { project: nameOf(project), version };
}

/**
 * Makes sure that no name on the blocklist gets into a video. Redaction takes
 * them out when a session is planned, but a name can be added to the list
 * after that, and older versions of a storyboard can be brought back.
 * @throws naming the step, though not the name.
 */
function checkNames(board: Storyboard, blocklist: string[]): void {
  // The credit always names the harness, whatever is on the list.
  const own = onScreenText(board).filter(({ text }) => text !== harnessName(board.source.harness));
  const found = own.find(({ text }) => hasBlockedName(text, blocklist));
  if (found) throw new Error(`a name on your blocklist is in this storyboard, at ${found.step}; plan the session again, which leaves it out, or take it out yourself`);
}

/** Renders a storyboard as it is, once its text is approved. */
async function renderBoard(project: Project, board: Storyboard, settings: RenderSettings, out: Output): Promise<number> {
  if (!(await isApproved(board)) && !(await review(board, out))) {
    out.note("Nothing rendered: the text on screen has to be approved first.");
    return 2;
  }
  const { size, format, fps } = settings;
  const output = settings.output ?? resolve(fileName(board.title, size, format));
  const dir = join(project.dir, `composition-${process.pid}`);
  await compose(board, {
    size,
    dir,
    onNote: (text) => noteOnce(out, text),
    ...(fps ? { fps } : {}),
    ...(settings.mute || format === "gif" ? { mute: true } : {}),
  });
  const started = performance.now();
  try {
    await out.progress((onProgress) =>
      render(dir, {
        output,
        format,
        ...(fps ? { fps } : {}),
        ...(settings.draft ? { quality: "draft" as const } : {}),
        ...(settings.docker ? { docker: true } : {}),
        onProgress,
      }),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  out.rendered({ file: output, seconds: duration(board), took: performance.now() - started });
  const storyboard = await keepRendered(project, board).catch((error: Error) => {
    out.note(`The video is fine, but its storyboard could not be kept: ${error.message}`);
    return undefined;
  });
  await recordReel(board, output, storyboard).catch((error: Error) => out.note(`The video is fine, but it could not be added to the library: ${error.message}`));
  return 0;
}

async function renderProject(project: Project, values: Values, out: Output): Promise<number> {
  const settings = renderSettings(values);
  const board = restyle(await applyPolicy(project, out, values.abstract), values);
  checkNames(board, (await policyFor(project.cwd)).blocklist);
  return renderBoard(project, board, settings, out);
}

/** Lists the versions of a storyboard, or what changed between two of them. */
async function history(target: string | undefined, values: Values, out: Output): Promise<void> {
  const name = nameOf(await findProject(target));
  if (values.diff !== undefined) {
    const [from, to, ...rest] = values.diff.split(",").map(Number);
    if (!from || !to || rest.length > 0) throw new Error("--diff takes the numbers of two versions, such as 2,5");
    const [before, after] = await Promise.all([projects().read(name, from), projects().read(name, to)]);
    out.changes(compareBoards(before.board, after.board));
    return;
  }
  const [versions, current] = await Promise.all([projects().list(name), projects().current(name)]);
  if (versions.length === 0) {
    out.note("This storyboard has no versions yet. One is saved when you plan, review, validate, or render it.");
    return;
  }
  out.history(versions.map((version) => ({ ...version, isCurrent: version.number === current })));
  if (current === undefined) out.note("The storyboard was edited since. That is kept too before anything replaces it.");
}

/**
 * Finds the version that someone asks for by its number, or by a video.
 * @throws when there is none.
 */
async function findVersion(wanted: string, target: string | undefined): Promise<{ project: string; version: number }> {
  if (/^\d+$/.test(wanted)) {
    const place = await findProject(target);
    return { project: nameOf(place), version: Number(wanted) };
  }
  if (target) throw new Error("a video has only one storyboard, so give nothing after its path");
  const reel = await new Catalog(home()).find(wanted);
  if (!reel) throw new Error(`${wanted} is neither the number of a version nor a video in your library`);
  if (!reel.storyboard) throw new Error("the storyboard of this video was not kept, as it was not rendered by Atogaki 0.6.0 or newer");
  return reel.storyboard;
}

/** Makes an earlier version the storyboard again. */
async function restore(wanted: string | undefined, target: string | undefined, out: Output): Promise<void> {
  if (!wanted) throw new Error("name the version to go back to, from atogaki history, or a video");
  const { project, version } = await findVersion(wanted, target);
  const { file, invalid } = await projects().restore(project, version);
  if (invalid) out.note(`The storyboard that was here before is not a valid one, so it was set aside: ${invalid}`);
  out.done(`Version ${version} is the storyboard again.`);
  out.line(file);
}

/** Adds videos made earlier to the library. */
async function library(command: string | undefined, paths: string[], values: Values, out: Output): Promise<number> {
  if (command !== "add") throw new Error("the only library command is `atogaki library add <path...>`");
  if (paths.length === 0) throw new Error("name the videos or folders to add");
  const result = await addToLibrary(paths, values.pack);
  out.added(result);
  return result.added.length === 0 && result.skipped.length > 0 ? 1 : 0;
}

async function previewProject(project: Project, target: string | undefined, values: Values, out: Output): Promise<number> {
  const size = oneOf("size", values.size, Size.options) ?? "16:9";
  const dir = join(project.dir, "preview");
  const write = async (current: Project) =>
    compose(restyle(await applyPolicy(current, out, values.abstract), values), { size, dir, inPlace: true, onNote: (text) => noteOnce(out, text), ...(values.mute ? { mute: true } : {}) });
  await write(project);
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(dirname(project.file), (_event, name) => {
    if (name !== basename(project.file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      openProject(target ?? project.file).then(write).then(
        () => out.done("Reloaded."),
        (error: Error) => out.note(error.message),
      );
    }, 150);
  });
  out.line(`Editing ${project.file} reloads the preview.`);
  const port = numberOf("port", values.port);
  try {
    return await preview(dir, port ? { port } : {});
  } finally {
    watcher.close();
  }
}

/** Lets the user choose among their sessions, and look at the packs as often as they like before that. */
async function pick(out: Output) {
  const sessions = await allSessions();
  if (sessions.length === 0) throw new Error("no saved sessions found on this machine");
  for (;;) {
    const ref = await out.choose(sessions);
    if (ref !== "packs") return ref;
    await browsePacks(out);
  }
}

/** Shows a storyboard that was just planned, and what the person should know about it. */
function showPlan({ ref, policy }: Opened, { board, file, invalid }: Project & { invalid?: string }, abstract: boolean | undefined, out: Output): void {
  if (invalid) noteOnce(out, `The storyboard that was here before is not a valid one, so it was set aside: ${invalid}`);
  if (board.mode === "abstract" && !abstract) noteOnce(out, `Abstract mode: ${policy.reason}`);
  if (policy.isLost && board.mode === "public") noteOnce(out, `The folder of this session is gone, so Atogaki could not check it for a policy: ${ref.cwd}`);
  out.storyboard(board);
  out.line(file);
}

async function plan(target: string | undefined, values: Values, out: Output): Promise<void> {
  const ref = target || !isInteractive() ? await findSession(target ?? "latest") : await pick(out);
  const options = planOptions(values);
  const style = await savedStyle();
  const opened = await openSession(ref);
  const work = values.commit ? await commitWork(opened, values.commit) : wholeSession(opened);
  showPlan(opened, await planWork(opened, work, options, (board) => restyle({ ...board, ...style }, values)), values.abstract, out);
}

/** The first answers of the form: what the options say, then the saved style, and then what is usual. */
function firstAnswers(values: Values, style: Partial<Style>, theme: string | null): Answers {
  const { cut, seed } = planOptions(values);
  const { size, format, fps } = renderSettings(values);
  return {
    abstract: values.abstract ?? false,
    sha: null,
    cut: cut ?? "standard",
    title: values.title ?? "",
    seed: seed === undefined ? "" : String(seed),
    pack: style.pack ?? "core",
    theme,
    joining: style.with ?? [],
    animations: style.animations ?? [],
    size,
    format,
    fps: fps || null,
    mute: values.mute ?? false,
    draft: values.draft ?? false,
    docker: values.docker ?? false,
    file: values.out ?? "",
  };
}

/**
 * Makes a video from beginning to end, and asks for everything on the way.
 * Options and the saved style are only the first answers, and everything that
 * can be wrong with them comes to light before the first question.
 */
async function make(values: Values, out: Output): Promise<number> {
  const style = restyle({ pack: "core", ...(await savedStyle()) }, values);
  const working = async () => {
    const { packs, broken } = await findPacks(style);
    for (const { name, reason } of broken) noteOnce(out, `Left out the pack ${name}, as it does not work: ${reason}`);
    return packs;
  };
  const packs = await working();
  checkPatterns(style.animations ?? [], packs.map(({ ref }) => ref).filter(({ animations }) => Object.keys(animations).length > 0));
  const start = firstAnswers(values, style, await findTheme(style.theme, style.pack ?? "core", style.with ?? [], packs));
  for (;;) {
    const opened = await openSession(await pick(out));
    // Packs may have been installed while the session was chosen.
    const choices = await findChoices(opened, await working());
    const asked = values.commit ? await commitWork(opened, values.commit) : undefined;
    const sha = asked?.commit?.sha ?? null;
    if (asked && !choices.works.some(({ commit }) => commit?.sha === sha)) choices.works.push(asked);
    const answers = await out.setup(opened.ref, choices, { ...start, sha });
    if (!answers) continue;
    const { title } = outline(answers, choices);
    const project = await planWork(opened, workOf(answers, choices), planOf(answers), (board) => ({ ...board, ...styleOf(answers, choices) }));
    showPlan(opened, project, answers.abstract, out);
    return renderBoard(project, await applyPolicy(project, out, answers.abstract), {
      ...answers,
      output: destination(answers, title),
      fps: answers.fps ?? undefined,
    }, out);
  }
}

/** Tests a pack and prints each problem once, however many frames show it. */
async function testPack(name: string, values: Values, out: Output): Promise<number> {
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
      const seen = new Set<string>();
      const once = findings.filter(({ code, selector, message }) => {
        const key = `${code} ${selector ?? ""} ${message}`;
        return !seen.has(key) && seen.add(key);
      });
      for (const { severity } of once) {
        if (severity === "error") errors++;
        else warnings++;
      }
      out.check({ name: check, findings: once.map((finding) => ({ ...finding, message: finding.message.split(/: hold it|; see references/)[0] as string })) });
    },
  });
  out.checked(errors, warnings);
  if (stills) out.line(`Pictures are in ${stills}`);
  return errors > 0 ? 1 : 0;
}

/** The version of this installation. */
async function version(): Promise<string> {
  const manifest = JSON.parse(await readFile(join(import.meta.dirname, "../package.json"), "utf8")) as { version: string };
  return manifest.version;
}

/** Everything to do with packs: getting them, and making them. */
async function pack(command: string | undefined, targets: string[], values: Values, out: Output): Promise<number> {
  const [target] = targets;
  switch (command) {
    case undefined:
      if (!isInteractive()) break;
      await browsePacks(out);
      return 0;
    case "search":
      await searchPacks(targets, out);
      return 0;
    case "install":
      await installPacks(targets, out);
      return 0;
    case "list":
      await printPacks(out);
      return 0;
    case "update":
      await updatePacks(targets, out);
      return 0;
    case "remove":
      await removePacks(targets, out);
      return 0;
    case "build":
      await writePack(target ?? ".", values.out ?? ".", out);
      return 0;
    case "new": {
      if (!target) throw new Error("name the folder for the new pack");
      const { dir, name, files } = await newPack(target);
      out.done(`Wrote ${name} to ${dir}: ${files.join(", ")}`);
      out.next("Test it with", `atogaki pack test ${/\s/.test(dir) ? JSON.stringify(dir) : dir} --stills stills`);
      out.line(`How it all works: ${guide()}`);
      return 0;
    }
    case "test":
      return testPack(target ?? ".", values, out);
    case "guide":
      out.line(guide());
      out.line(`The code of the core pack is in ${examples()}`);
      for (const { name, dir } of await listPacks()) out.line(`The code of ${name} is in ${dir}`);
      return 0;
  }
  throw new Error("the pack commands are search, install, list, update, remove, new, test, build, and guide; see atogaki --help");
}

async function run(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: OPTIONS, allowPositionals: true });
  const [command, target] = positionals;
  if (values.version) {
    process.stdout.write(`${await version()}\n`);
    return 0;
  }
  const out = await openOutput();
  if (values.help || command === "help" || (!command && !isInteractive())) {
    out.help(HELP);
    return 0;
  }
  switch (command) {
    case undefined:
      return make(values, out);
    case "plan":
      await plan(target, values, out);
      return 0;
    case "preview":
      return previewProject(await openProject(target), target, values, out);
    case "review":
      return (await review(await applyPolicy(await openEdited(target, out), out, values.abstract), out, values.approve)) ? 0 : 2;
    case "render":
      return renderProject(await openProject(target), values, out);
    case "history":
      await history(target, values, out);
      return 0;
    case "restore":
      await restore(target, positionals[2], out);
      return 0;
    case "library":
      return library(target, positionals.slice(2), values, out);
    case "validate":
      out.storyboard((await openEdited(target, out)).board);
      return 0;
    case "animations":
      out.animations(await listAnimations(positionals.slice(1)));
      return 0;
    case "pack":
      return pack(target, positionals.slice(2), values, out);
    case "update":
      if (target) throw new Error("update always gets the latest version; for another one, see https://atogaki.dev/install/#update");
      await update({ version: await version(), check: values.check, force: values.force }, out.line);
      return 0;
    default:
      throw new Error(`unknown command "${command}"; see atogaki --help`);
  }
}

/** Runs the CLI and returns its exit code: 0 done, 1 failed, 2 not approved, 130 stopped by the person. */
export async function main(args: string[]): Promise<number> {
  noted.clear();
  try {
    return await run(args);
  } catch (error) {
    if (error instanceof Cancelled) return 130;
    (await openOutput()).error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
