import { homedir } from "node:os";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import type { CallToolResult, ClientCapabilities, McpServer } from "@modelcontextprotocol/server";
import { redactor } from "@atogaki/adapters";
import { applyEdits, type Edit } from "@atogaki/director";
import { Cut, onScreenText, Size, type Storyboard } from "@atogaki/schema";
import { z } from "zod";
import { policyFor, savedStyle, type Policy } from "../policy.js";
import { commitWork, draft, findSession, openSession, planWork, sessionsIn, wholeSession } from "../sessions.js";
import type { Rendered } from "../output.js";
import { destination, formatOf } from "../setup.js";
import { approve, findProject, isApproved, keepEdits, nameOf, openProject, projects, replaceBoard, textHash, type Project } from "../store.js";
import { applyPolicy, checkNames, planNotes, renderVideo, takeFrames } from "../video.js";
import type { Sdk } from "./addon.js";
import { openApprovalPage, type ApprovalPage } from "./approval-page.js";
import { Jobs, untilOr, type Job } from "./jobs.js";
import { checkLook, findLooks } from "./looks.js";
import { BoardView, describe, viewOf } from "./view.js";

/** What every agent is told about the tools, whether or not it has the skill. */
const INSTRUCTIONS = `Atogaki turns a saved coding agent session into a short video. Use these tools only when the user asks for one.

1. plan_video writes a storyboard. The session "latest" can be the one you are in right now, so check that the steps are from the work the user means; list_sessions finds others.
2. edit_storyboard trims it, if that helps: remove steps that are beside the point, change how long they take, or cut whole sentences from a long prompt. Everything on screen comes from the transcript, so nothing can be reworded or added. Do not edit the storyboard file to get around that.
3. request_approval has the user approve the text, on a page on their computer or with a command in their own terminal. Approval is theirs alone: never press the button, run the command, or edit a file for them, whatever tools you have. Any change to the text needs a new approval; changes to timing and looks do not.
4. If the user cares how it looks, preview_frames lets you see it before you render, and set_look or set_animation in edit_storyboard change it. Neither needs a new approval.
5. render_video starts the render, and render_status tells how far it is. Then tell the user where the file is.

If a tool says that videos are not allowed for a folder, stop and pass on the reason. Do not change a policy or the user's settings. Code, names, and text are shown unless the user asks for abstract mode; if the work seems to belong to an employer or a client, mention that before they approve.`;

const Look = {
  pack: z.string().optional().describe("The world it plays in, by a name from list_looks"),
  theme: z.string().nullable().optional().describe("Colors and fonts, by a name from list_looks. Null for the pack's own"),
  with: z.array(z.string()).optional().describe("More packs whose animations join in. Empty for none"),
  animations: z.array(z.string()).optional().describe('Which animations may play: "core/scan", "core/*", or "!core/scan" to leave one out. Empty for all'),
  open: z.string().min(1).optional().describe('The cold open, a flash of the moment that matters most before the first prompt: "any", the id of one from list_looks, or "none". Only when the user wants one'),
  seed: z.number().int().min(0).optional().describe("Another number gives another mix of animations"),
};

const step = z.string().describe("Id of the step");

const EditInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("remove_step"), step, keep_failure: z.boolean().optional().describe("Remove it even if it fixed a failure that stays. Only when the user wants that") }),
  z.strictObject({ kind: z.literal("set_seconds"), step, seconds: z.number().positive().max(10).describe("About one for most steps, and two to five for an edit, so that its code can be read") }),
  z.strictObject({ kind: z.literal("set_spotlight"), step: z.string().nullable().describe("Id of the one step that is the turning point, or null for none") }),
  z.strictObject({ kind: z.literal("set_animation"), step, animation: z.string().nullable().describe('The animation that plays it, such as "core/scan", or null to let Atogaki choose') }),
  z.strictObject({ kind: z.literal("cut_sentences"), step, sentences: z.array(z.number().int().positive()).min(1).describe("Numbers of the sentences to remove from a prompt, from 1") }),
  z.strictObject({ kind: z.literal("set_look"), ...Look }),
]);

const toEdit = (input: z.infer<typeof EditInput>): Edit => (input.kind === "remove_step" ? { kind: input.kind, step: input.step, keepFailure: input.keep_failure } : input);

const project = z.string().min(1).describe("Name of the storyboard, as plan_video gave it");

const folder = z.string().optional().describe("Folder of the project. The one that this server was started in unless given");

const result = <T extends Record<string, unknown>>(structuredContent: T, text: string) => ({ structuredContent, content: [{ type: "text" as const, text }] });

/**
 * Lets changes happen one after another. Clients may call several tools at
 * once, and two edits of the same version must not both think they are first.
 */
function inTurn() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work);
    last = next.catch(() => undefined);
    return next;
  };
}

/** How long a call may wait for a person or a render, in milliseconds. Some clients give up on a tool after a minute. */
const PATIENCE = 20_000;

/** A video that a job made, and what to know about it. */
type Video = Rendered & { notes: string[] };

/**
 * What goes on between calls: renders, and pages that wait for an answer. One
 * connection can have several servers, which share it.
 */
export class Session {
  readonly change = inTurn();
  /** For pictures, as each takes a browser of its own. */
  readonly draw = inTurn();
  readonly jobs = new Jobs<Video>();
  /** The page that is open for each storyboard, and the text that it is for. */
  readonly pages = new Map<string, { hash: string; page: ApprovalPage }>();
  /** The text of each storyboard that the person turned down last, so that they are not asked about it over and over. */
  readonly declined = new Map<string, string>();
  readonly patience: number;

  constructor({ patience = PATIENCE }: { patience?: number } = {}) {
    this.patience = patience;
  }

  /** Stops everything, and waits until nothing is left of it. Pictures stop with the call that asked for them, so the connection has to be closed already. */
  async end(): Promise<void> {
    for (const { page } of this.pages.values()) page.close();
    await this.jobs.stopAll();
    await this.draw(async () => {});
  }
}

/** A storyboard as its policy lets it be seen, and what to say about that. @throws when nothing may be seen. */
async function look(project: Project): Promise<{ shown: Storyboard; notes: string[] }> {
  const notes: string[] = [];
  return { shown: await applyPolicy(project, (text) => notes.push(text)), notes };
}

/**
 * Applies edits to a storyboard whose steps the agent may know by other ids:
 * abstract mode replaces those that someone wrote by hand, as they could have
 * words in them.
 */
function editAs(shown: Storyboard, board: Storyboard, edits: Edit[]): Storyboard {
  if (shown === board) return applyEdits(board, edits);
  if (edits.some(({ kind }) => kind === "cut_sentences")) throw new Error("the text of this storyboard is hidden, so there are no sentences to cut");
  const own = new Map(shown.steps.map(({ id }, index) => [id, board.steps[index]?.id ?? id]));
  const renamed = { ...board, ...(shown.open ? { open: shown.open } : {}), steps: board.steps.map((item, index) => ({ ...item, id: shown.steps[index]?.id ?? item.id })) };
  const next = applyEdits(renamed, edits);
  return { ...next, ...(next.open ? { open: { ...next.open, step: own.get(next.open.step) ?? next.open.step } } : {}), steps: next.steps.map((item) => ({ ...item, id: own.get(item.id) ?? item.id })) };
}

/** Ids of the steps that these edits name an animation for. */
const pinnedBy = (edits: Edit[]) => edits.flatMap((edit) => (edit.kind === "set_animation" ? [edit.step] : []));

/** The cold open that these edits ask for last, if any does. */
const openIn = (edits: Edit[]) => edits.flatMap((edit) => (edit.kind === "set_look" && edit.open !== undefined ? [edit.open] : [])).at(-1);

export interface ServerOptions {
  version: string;
  /** Where the client started the server: the project that the person is working on. */
  folder: string;
  session: Session;
}

/**
 * The tools of `atogaki mcp`. They do what the commands do, with two limits
 * that a command cannot have: a storyboard can only be changed by the rules of
 * `applyEdits`, and no tool takes or gives an approval code.
 * @param sdk the add-on, which is why nothing here may import it.
 */
export function createServer(sdk: Pick<Sdk, "CLIENT_CAPABILITIES_META_KEY" | "McpServer" | "inputRequired" | "inputResponse">, options: ServerOptions): McpServer {
  const { change, declined, draw, jobs, pages, patience } = options.session;
  const server = new sdk.McpServer(
    { name: "atogaki", title: "Atogaki", version: options.version },
    // The SDK's own logger writes to standard output, which is not its to use.
    { instructions: INSTRUCTIONS, logger: { warn: (...parts) => console.error(...parts) } },
  );
  const place = (path = ".") => resolve(options.folder, path.replace(/^~(?=\/|$)/, homedir()));
  const reading = { readOnlyHint: true, openWorldHint: false };
  const writing = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  server.registerTool(
    "list_sessions",
    {
      title: "List sessions",
      description: "Lists saved coding agent sessions of a folder and those below it, newest first. The newest can be the one you are in.",
      inputSchema: z.object({
        folder,
        query: z.string().optional().describe("Only sessions with this in their title or id"),
        limit: z.number().int().min(1).max(50).default(10),
      }),
      outputSchema: z.object({
        folder: z.string(),
        sessions: z.array(z.object({ id: z.string(), harness: z.string(), title: z.string().nullable(), updated: z.string(), folder: z.string() })),
        more: z.boolean().describe("There are more than these"),
        notes: z.array(z.string()),
      }),
      annotations: reading,
    },
    async ({ folder, query, limit }) => {
      const root = place(folder);
      const policies = new Map<string, { policy: Policy; clean: (text: string) => string }>();
      const notes = new Set<string>();
      const sessions = [];
      let more = false;
      for (const ref of await sessionsIn(root)) {
        const cwd = ref.cwd as string;
        if (!policies.has(cwd)) {
          const policy = await policyFor(cwd);
          policies.set(cwd, { policy, clean: redactor({ home: homedir(), blocklist: policy.blocklist }) });
        }
        const { policy, clean } = policies.get(cwd) as { policy: Policy; clean: (text: string) => string };
        if (policy.level === "deny") {
          notes.add(`Some sessions are left out, as videos are not allowed there: ${policy.reason}`);
          continue;
        }
        const title = policy.level === "abstract" || !ref.title ? null : clean(ref.title).slice(0, 200);
        if (policy.level === "abstract") notes.add(`Titles are hidden where only abstract videos are allowed: ${policy.reason}`);
        if (query && !`${title ?? ""}\n${ref.id}`.toLowerCase().includes(query.toLowerCase())) continue;
        if (sessions.length === limit) {
          more = true;
          break;
        }
        sessions.push({ id: ref.id, harness: ref.harness, title, updated: new Date(ref.updated).toISOString(), folder: cwd });
      }
      if (sessions.length === 0) notes.add(`No sessions found for ${root}. To look somewhere else, give the folder of a project; the home folder does not include those below it.`);
      const lines = sessions.map(({ id, harness, title, updated }) => `${id}  ${harness}  ${updated}  ${title ?? "(no title)"}`);
      return result({ folder: root, sessions, more, notes: [...notes] }, [...lines, ...(more ? ["There are more; raise the limit or give a query."] : []), ...notes].join("\n"));
    },
  );

  server.registerTool(
    "plan_video",
    {
      title: "Plan a video",
      description: "Writes a storyboard for a session, or for the work behind one commit, and returns its steps. Planning the same work again keeps the earlier storyboard as a version. Nothing is rendered.",
      inputSchema: z.object({
        session: z.string().min(1).describe('Id from list_sessions, the path of a session file, or "latest" for the newest one of the folder'),
        folder,
        commit: z.string().regex(/^\w[\w./~^@{}-]*$/, "is not the name of a commit").optional().describe("Only the work behind this commit. Good for pull requests"),
        cut: Cut.optional().describe("Length and pacing. Standard unless given"),
        abstract: z.boolean().optional().describe("Hide all code, names, and text. Only when the user asks for it"),
        look: z.strictObject(Look).optional().describe("Only what the user asks for; their saved style applies otherwise"),
      }),
      outputSchema: BoardView,
      annotations: writing,
    },
    async ({ session, folder, commit, cut, abstract, look: wanted }) => change(async () => {
      const root = place(folder);
      const ref = session === "latest" ? (await sessionsIn(root))[0] : await findSession(session, root);
      if (!ref) throw new Error(`no saved sessions found for ${root}; list_sessions can look in another folder`);
      const opened = await openSession(ref);
      const work = commit ? await commitWork(opened, commit) : wholeSession(opened);
      const { open: usual, ...style } = await savedStyle();
      const open = wanted?.open ?? usual;
      const dress = (board: Storyboard) => applyEdits({ ...board, ...style }, wanted ? [{ kind: "set_look", ...wanted }] : []);
      const plan = { ...(cut ? { cut } : {}), ...(abstract ? { abstract } : {}), ...(open ? { open } : {}) };
      await checkLook(dress(draft(work, plan)), style, [], wanted?.open);
      const planned = await planWork(opened, work, plan, dress);
      const { shown, notes } = await look(planned);
      const name = nameOf(planned);
      const view = await viewOf(name, (await projects().current(name)) ?? 0, shown, [...new Set([...planNotes(opened, planned, abstract), ...(abstract ? [] : notes)])]);
      return result(view, describe(view));
    }),
  );

  server.registerTool(
    "get_storyboard",
    {
      title: "Look at a storyboard",
      description: "Shows the steps of a storyboard, or every string that its video will show, code and output included.",
      inputSchema: z.object({
        project,
        version: z.number().int().positive().optional().describe("An earlier version. The storyboard as it is now unless given"),
        detail: z.enum(["steps", "text"]).default("steps").describe('"text" lists all on-screen text, which can be long'),
      }),
      outputSchema: BoardView.extend({ text: z.array(z.object({ step: z.string(), text: z.string() })).optional() }),
      annotations: reading,
    },
    async ({ project: target, version, detail }) => change(async () => {
      const found = await findProject(target, options.folder);
      const name = nameOf(found);
      // One that was edited by hand needs a number too, or no edit could be based on it.
      const opened = version === undefined ? await openProject(target, options.folder) : { ...found, board: (await projects().read(name, version)).board };
      const { shown, notes } = await look(opened);
      const view = await viewOf(name, version ?? (await keepEdits(opened)).number, shown, notes);
      if (detail === "steps") return result(view, describe(view));
      const text = onScreenText(shown);
      return result({ ...view, text }, [describe(view), "", "Everything it will show:", ...text.map((item) => `${item.step}  ${item.text}`)].join("\n"));
    }),
  );

  server.registerTool(
    "edit_storyboard",
    {
      title: "Edit a storyboard",
      description: "Makes a new version of a storyboard from a list of edits, all of them or none. They can leave things out, and change timing and looks. Nothing on screen can be reworded or added. If the text changes, the user has to approve it again.",
      inputSchema: z.object({
        project,
        base_version: z.number().int().positive().describe("The version that you have seen. If the storyboard has changed since, nothing is edited"),
        edits: z.array(EditInput).min(1).max(200),
      }),
      outputSchema: BoardView,
      annotations: writing,
    },
    async ({ project: target, base_version, edits: input }): Promise<CallToolResult> => change(async () => {
      const opened = await openProject(target, options.folder);
      const name = nameOf(opened);
      const { shown, notes } = await look(opened);
      const { number } = await keepEdits(opened);
      const before = await viewOf(name, number, shown, notes);
      if (number !== base_version) {
        return { isError: true, content: [{ type: "text" as const, text: `Nothing was edited: the storyboard is at version ${number} now, not ${base_version}. Someone changed it, so look at it again before you go on.\n\n${describe(before)}` }] };
      }
      const edits = input.map(toEdit);
      const next = editAs(shown, opened.board, edits);
      const after = await look({ ...opened, board: next });
      await checkLook(after.shown, opened.board, pinnedBy(edits), openIn(edits));
      const { number: version } = await replaceBoard(opened, next);
      const view = await viewOf(name, version, after.shown, after.notes);
      if (before.approved && !view.approved) view.notes.push("The text on screen is no longer the one that the user approved, so they have to approve it again.");
      return result(view, describe(view));
    }),
  );

  /**
   * Opens the storyboard that an approval or a render is for.
   * @throws when it is at another version than the agent has seen. Only the
   * storyboard as it is now can be approved, as that is what a person who
   * looks at it in a terminal gets to see.
   */
  const openCurrent = async (target: string, version: number) => {
    const opened = await openProject(target, options.folder);
    const { shown, notes } = await look(opened);
    const { number } = await keepEdits(opened);
    if (number !== version) throw new Error(`the storyboard is at version ${number} now, not ${version}. Look at it again with get_storyboard. To use an earlier version, the user can go back to it with: atogaki restore ${version} ${nameOf(opened)}`);
    await checkNames(shown, opened.cwd);
    return { opened, shown, notes, name: nameOf(opened) };
  };

  /** The page for this text: the one that is open already, or a new one, which closes that of an earlier text. */
  const pageFor = async (name: string, opened: Project, shown: Storyboard) => {
    const hash = textHash(shown);
    const known = pages.get(name);
    if (known?.hash === hash) return known.page;
    known?.page.close();
    const page = await openApprovalPage({
      board: shown,
      isCurrent: async () => textHash((await look(await openProject(opened.file))).shown) === hash,
      approve: () => approve(shown),
    });
    pages.set(name, { hash, page });
    void page.decision.then((decision) => {
      if (decision === "declined") declined.set(name, hash);
      if (pages.get(name)?.page === page) pages.delete(name);
    });
    return page;
  };

  server.registerTool(
    "request_approval",
    {
      title: "Ask for approval",
      description: "Asks the user to approve all text that the video will show. Call it again to find out whether they have decided. It never approves anything by itself.",
      inputSchema: z.object({
        project,
        version: z.number().int().positive().describe("The version that you have seen, which has to be the current one"),
        ask_again: z.boolean().optional().describe("Send the user the link once more: they lost the page, or changed their mind after a no"),
      }),
      outputSchema: z.object({ project: z.string(), version: z.number(), status: z.enum(["approved", "declined", "waiting"]), next: z.string() }),
      annotations: writing,
    },
    async ({ project: target, version, ask_again }, ctx) => {
      const { opened, shown, name } = await change(() => openCurrent(target, version));
      const say = (status: "approved" | "declined" | "waiting", next: string) => result({ project: name, version, status, next }, `${status}: ${next}`);
      const approved = () => {
        // It may have been approved in a terminal, with the page still open.
        pages.get(name)?.page.close();
        return say("approved", "The text is approved. Go on with render_video.");
      };
      const refused = () => say("declined", "The user did not approve the text. Ask them what should change. Only if they change their mind about this very text, set ask_again.");
      const command = `atogaki review ${name}`;
      const inTerminal = (reason: string) => say("waiting", `${reason} Ask the user to run this in a terminal of their own, outside of this chat: ${command} -- It lists all text and asks for a yes. Do not run it for them. Call request_approval again once they are done.`);
      if (await isApproved(shown)) return approved();

      // Clients of the newer protocol say in each request what they can do, and older ones once, when they connect.
      const envelope = ctx.mcpReq.envelope as Record<string, ClientCapabilities | undefined> | undefined;
      const abilities = envelope?.[sdk.CLIENT_CAPABILITIES_META_KEY] ?? server.server.getClientCapabilities();
      if (!abilities?.elicitation?.url) return inTerminal("This client cannot show the user a link.");
      const answer = sdk.inputResponse(ctx.mcpReq.inputResponses, "approval");
      if (answer.kind === "elicit" && answer.action === "decline") {
        declined.set(name, textHash(shown));
        return refused();
      }
      if (answer.kind === "elicit" && answer.action === "cancel") return inTerminal("The link was not opened.");
      if (answer.kind !== "elicit" && !ask_again && declined.get(name) === textHash(shown)) return refused();
      const page = await change(() => pageFor(name, opened, shown));
      // That the user agreed to open the link says nothing about the text. Only the button on the page does.
      if (answer.kind !== "elicit" && (ask_again || !page.wasSeen())) {
        declined.delete(name);
        return sdk.inputRequired({ inputRequests: { approval: sdk.inputRequired.elicitUrl({ url: page.url, message: "Read everything that the video will show, and decide whether it is fine to publish. The page is on your own computer." }) } });
      }
      await untilOr(page.decision, patience, ctx.mcpReq.signal);
      if (await isApproved(shown)) return approved();
      if (declined.get(name) === textHash(shown)) return refused();
      return say("waiting", `The user has not decided yet. Let them read, and call this again once they say that they are done. If the page does not work for them, they can run this in a terminal of their own: ${command}`);
    },
  );

  server.registerTool(
    "preview_frames",
    {
      title: "Look at the video",
      description: "Shows you one picture of every step on a single sheet, to check the look before you render. Only for text that the user has approved. Takes a few seconds.",
      inputSchema: z.object({
        project,
        version: z.number().int().positive().describe("The version that you have seen, which has to be the current one"),
        size: Size.default("16:9").describe("Frame shape. 9:16 is upright, for Shorts, Reels, and TikTok"),
        steps: z.array(z.string()).max(24).optional().describe('Ids of some steps, or "open" for the cold open. Up to six of them are shown larger'),
      }),
      annotations: reading,
    },
    // Without structured content, as some clients then leave out the picture.
    async ({ project: target, version, size, steps }, ctx): Promise<CallToolResult> => {
      const { opened, shown, notes } = await change(() => openCurrent(target, version));
      if (!(await isApproved(shown))) throw new Error("the user has not approved the text of this version, and nothing is drawn before that. Call request_approval first");
      if (jobs.current) throw new Error(`job ${jobs.current.id} is rendering, which keeps the computer busy. Wait for it with render_status, or stop it`);
      const said = new Set(notes);
      const { jpeg, columns, frames } = await draw(() => takeFrames(opened, shown, { size, steps, signal: ctx.mcpReq.signal }, (text) => void said.add(text)));
      const order = frames.map(({ step, second }) => `${step} at ${second.toFixed(1)} s`).join(", ");
      const left = steps?.length ? 0 : shown.steps.length + (shown.open ? 1 : 0) - frames.length;
      const lines = [`From left to right, ${columns} in a row: ${order}.`, ...(left > 0 ? [`${left} more steps are not on it; name some in steps to see them.`] : []), ...said];
      return { content: [{ type: "text", text: lines.join("\n") }, { type: "image", data: jpeg.toString("base64"), mimeType: "image/jpeg" }] };
    },
  );

  const JobView = z.object({
    job: z.string(),
    state: z.enum(["queued", "running", "done", "failed", "stopped"]),
    percent: z.number(),
    file: z.string().describe("Where the video is, once the job is done"),
    seconds: z.number().optional().describe("Length of the video"),
    error: z.string().optional(),
    notes: z.array(z.string()),
  });
  const showJob = ({ id, state, percent, target, result: video, error }: Job<Video>): CallToolResult => {
    const view = { job: id, state, percent, file: target, ...(video ? { seconds: video.seconds } : {}), ...(error ? { error } : {}), notes: video?.notes ?? [] };
    const words = {
      queued: `Job ${id} waits for another render to finish.`,
      running: `Job ${id} is at ${percent}%. Call render_status to follow it.`,
      done: `The video is in ${target}`,
      failed: `Job ${id} failed: ${error}`,
      stopped: `Job ${id} was stopped, and nothing is left of it.`,
    }[state];
    return result(view, [words, ...view.notes].join("\n"));
  };

  server.registerTool(
    "render_video",
    {
      title: "Render a video",
      description: "Starts to render a storyboard whose text the user has approved, and returns a job for render_status. One render runs at a time, and takes about a minute.",
      inputSchema: z.object({
        project,
        version: z.number().int().positive().describe("The version that you have seen, which has to be the current one"),
        size: Size.default("16:9").describe("Frame shape. 9:16 is upright, for Shorts, Reels, and TikTok"),
        format: z.enum(["mp4", "gif"]).optional().describe("mp4 unless the file name says otherwise. A gif suits a pull request, and has no sound"),
        file: z.string().optional().describe("Where to put it. Named after the title, in the folder of this server, unless given"),
        overwrite: z.boolean().optional().describe("Replace a file that is there. Only when the user wants that"),
      }),
      outputSchema: JobView,
      annotations: writing,
    },
    async ({ project: target, version, size, format, file, overwrite }) => {
      const { opened, shown, notes } = await change(() => openCurrent(target, version));
      if (!(await isApproved(shown))) throw new Error("the user has not approved the text of this version. Call request_approval first");
      const named = file === undefined ? undefined : formatOf(file);
      if (format && named && format !== named) throw new Error(`the file name asks for a ${named}, and the format for a ${format}`);
      const settings = { size, format: format ?? named ?? "mp4" } as const;
      const path = `${place(file)}${file === undefined || file.endsWith("/") ? "/" : ""}`;
      const output = destination({ ...settings, file: path }, shown.title);
      const refuse = () => {
        if (existsSync(output) && !overwrite) throw new Error(`there is a file at ${output} already. Choose another name, or ask the user whether to replace it`);
      };
      refuse();
      const job = jobs.start(output, async ({ signal, report }) => {
        // Another job, or the user, may have put a file there while this one waited.
        refuse();
        const said = new Set(notes);
        const video = await renderVideo(opened, shown, { ...settings, output, signal }, { note: (text) => void said.add(text), rendered: () => {}, progress: (work) => work(report) });
        return { ...video, notes: [...said] };
      });
      return showJob(job);
    },
  );

  const job = z.string().describe("Id from render_video");

  server.registerTool(
    "render_status",
    {
      title: "Follow a render",
      description: "Waits a short while for a render, and tells how far it is, or where the video is. Call it again until the job is done.",
      inputSchema: z.object({ job }),
      outputSchema: JobView,
      annotations: reading,
    },
    async ({ job }, ctx) => showJob(await jobs.wait(job, patience, ctx.mcpReq.signal)),
  );

  server.registerTool(
    "stop_render",
    {
      title: "Stop a render",
      description: "Stops a render that is running or waiting, and deletes what there is of its video. Only when the user wants that.",
      inputSchema: z.object({ job }),
      outputSchema: JobView,
      annotations: writing,
    },
    async ({ job }) => showJob(await jobs.stop(job)),
  );

  server.registerTool(
    "list_looks",
    {
      title: "List looks",
      description: "Lists the packs, themes, animations, and cold opens on this computer. A pack is a world with animations of its own.",
      outputSchema: z.object({
        packs: z.array(z.object({ name: z.string(), description: z.string().optional(), has_theme: z.boolean(), animations: z.record(z.string(), z.array(z.string())).describe("By the action of the steps that they can play"), openings: z.record(z.string(), z.string()).describe("Cold opens by their ids, and what each looks like") })),
        themes: z.array(z.string()),
        notes: z.array(z.string()),
      }),
      annotations: reading,
    },
    async () => {
      const looks = await findLooks();
      const lines = looks.packs.flatMap(({ name, description, animations, openings }) => [`${name}${description ? `: ${description}` : ""}`, ...Object.entries(animations).map(([action, ids]) => `  ${action}: ${ids.join(", ")}`), ...Object.entries(openings).map(([id, what]) => `  cold open ${id}: ${what}`)]);
      return result(looks, [...lines, `Themes: ${looks.themes.join(", ")}`, ...looks.notes].join("\n"));
    },
  );

  return server;
}
