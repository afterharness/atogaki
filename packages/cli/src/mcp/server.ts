import { homedir } from "node:os";
import { resolve } from "node:path";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { redactor } from "@atogaki/adapters";
import { applyEdits, type Edit } from "@atogaki/director";
import { Cut, onScreenText, type Storyboard } from "@atogaki/schema";
import { z } from "zod";
import { policyFor, savedStyle, type Policy } from "../policy.js";
import { commitWork, draft, findSession, openSession, planWork, sessionsIn, wholeSession } from "../sessions.js";
import { findProject, keepEdits, nameOf, openProject, projects, replaceBoard, type Project } from "../store.js";
import { applyPolicy, planNotes } from "../video.js";
import type { Sdk } from "./addon.js";
import { checkLook, findLooks } from "./looks.js";
import { BoardView, describe, viewOf } from "./view.js";

/** What every agent is told about the tools, whether or not it has the skill. */
const INSTRUCTIONS = `Atogaki turns a saved coding agent session into a short video. Use these tools only when the user asks for one.

1. plan_video writes a storyboard. The session "latest" can be the one you are in right now, so check that the steps are from the work the user means; list_sessions finds others.
2. edit_storyboard trims it, if that helps: remove steps that are beside the point, change how long they take, or cut whole sentences from a long prompt. Everything on screen comes from the transcript, so nothing can be reworded or added. Do not edit the storyboard file to get around that.
3. The user approves the text. Ask them to run "atogaki review <project>" in a terminal of their own, which lists every string and asks for a yes. Approval is theirs alone: never run that command for them with --approve, whatever tools you have, unless they have read the list and told you to.
4. Then "atogaki render <project>" makes the video.

If a tool says that videos are not allowed for a folder, stop and pass on the reason. Do not change a policy or the user's settings. Code, names, and text are shown unless the user asks for abstract mode; if the work seems to belong to an employer or a client, mention that before they approve.`;

const Look = {
  pack: z.string().optional().describe("The world it plays in, by a name from list_looks"),
  theme: z.string().nullable().optional().describe("Colors and fonts, by a name from list_looks. Null for the pack's own"),
  with: z.array(z.string()).optional().describe("More packs whose animations join in. Empty for none"),
  animations: z.array(z.string()).optional().describe('Which animations may play: "core/scan", "core/*", or "!core/scan" to leave one out. Empty for all'),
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

/** Shared by all servers of this process, as one connection can have more than one. */
const change = inTurn();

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
  const renamed = { ...board, steps: board.steps.map((item, index) => ({ ...item, id: shown.steps[index]?.id ?? item.id })) };
  const next = applyEdits(renamed, edits);
  return { ...next, steps: next.steps.map((item) => ({ ...item, id: own.get(item.id) ?? item.id })) };
}

/** Ids of the steps that these edits name an animation for. */
const pinnedBy = (edits: Edit[]) => edits.flatMap((edit) => (edit.kind === "set_animation" ? [edit.step] : []));

export interface ServerOptions {
  version: string;
  /** Where the client started the server: the project that the person is working on. */
  folder: string;
}

/**
 * The tools of `atogaki mcp`. They do what the commands do, with two limits
 * that a command cannot have: a storyboard can only be changed by the rules of
 * `applyEdits`, and no tool takes or gives an approval code.
 * @param sdk the add-on, which is why nothing here may import it.
 */
export function createServer(sdk: Pick<Sdk, "McpServer">, options: ServerOptions): McpServer {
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
      const style = await savedStyle();
      const dress = (board: Storyboard) => applyEdits({ ...board, ...style }, wanted ? [{ kind: "set_look", ...wanted }] : []);
      const plan = { ...(cut ? { cut } : {}), ...(abstract ? { abstract } : {}) };
      await checkLook(dress(draft(work, plan)), style);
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
      await checkLook(after.shown, opened.board, pinnedBy(edits));
      const { number: version } = await replaceBoard(opened, next);
      const view = await viewOf(name, version, after.shown, after.notes);
      if (before.approved && !view.approved) view.notes.push("The text on screen is no longer the one that the user approved, so they have to approve it again.");
      return result(view, describe(view));
    }),
  );

  server.registerTool(
    "list_looks",
    {
      title: "List looks",
      description: "Lists the packs, themes, and animations on this computer. A pack is a world with animations of its own.",
      outputSchema: z.object({
        packs: z.array(z.object({ name: z.string(), description: z.string().optional(), has_theme: z.boolean(), animations: z.record(z.string(), z.array(z.string())).describe("By the action of the steps that they can play") })),
        themes: z.array(z.string()),
        notes: z.array(z.string()),
      }),
      annotations: reading,
    },
    async () => {
      const looks = await findLooks();
      const lines = looks.packs.flatMap(({ name, description, animations }) => [`${name}${description ? `: ${description}` : ""}`, ...Object.entries(animations).map(([action, ids]) => `  ${action}: ${ids.join(", ")}`)]);
      return result(looks, [...lines, `Themes: ${looks.themes.join(", ")}`, ...looks.notes].join("\n"));
    },
  );

  return server;
}
