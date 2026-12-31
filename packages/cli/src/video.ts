import { hasBlockedName } from "@atogaki/adapters";
import { toAbstract } from "@atogaki/director";
import { locate } from "@atogaki/render";
import { harnessName, onScreenText, type Storyboard } from "@atogaki/schema";
import { policyFor, type Style } from "./policy.js";
import type { Opened } from "./sessions.js";
import { keepEdits, openProject, type Project } from "./store.js";

/**
 * The steps from a storyboard to its video, for whoever asks for them. Nothing
 * here writes to the terminal or asks a question: what a person should know
 * about goes to a `Note`, and the caller decides how to pass it on.
 */
export type Note = (text: string) => void;

/**
 * Puts another look on top of what a storyboard says. Parts that are missing
 * stay as they are. Paths become absolute, because a storyboard is often
 * rendered from another folder.
 */
export function restyle<T extends Partial<Style>>(board: T, { pack, theme, with: joining, animations }: Partial<Style>): T {
  return {
    ...board,
    ...(pack ? { pack: locate(pack) } : {}),
    ...(theme ? { theme: locate(theme) } : {}),
    ...(joining?.length ? { with: joining.map((name) => locate(name)) } : {}),
    ...(animations?.length ? { animations } : {}),
  };
}

/**
 * Applies the repo's current policy to a storyboard about to be shown. This
 * runs again at render time because the storyboard may have been edited, or
 * the policy changed, since it was planned.
 * @throws when the policy forbids videos.
 */
export async function applyPolicy(project: Project, onNote: Note, abstract = false): Promise<Storyboard> {
  const policy = await policyFor(project.cwd);
  if (policy.level === "deny") throw new Error(`videos are not allowed here: ${policy.reason}`);
  const mustHide = abstract || policy.level === "abstract" || project.board.mode === "abstract";
  if (!abstract && policy.level === "abstract") onNote(`Abstract mode: ${policy.reason}`);
  else if (!abstract && mustHide) onNote("This storyboard was planned in abstract mode, so its text is gone. To show the text, plan the session again.");
  return mustHide ? toAbstract(project.board) : project.board;
}

/** Opens a storyboard and saves what was edited in it. Checking a storyboard still works when that does not. */
export async function openEdited(target: string | undefined, onNote: Note): Promise<Project> {
  const project = await openProject(target);
  await keepEdits(project).catch((error: Error) => onNote(`This storyboard could not be added to its history: ${error.message}`));
  return project;
}

/**
 * Makes sure that no name on the blocklist gets into a video. Redaction takes
 * them out when a session is planned, but a name can be added to the list
 * after that, and older versions of a storyboard can be brought back.
 * @param cwd the folder of the session, whose policy may name more.
 * @throws naming the step, though not the name.
 */
export async function checkNames(board: Storyboard, cwd: string | undefined): Promise<void> {
  const { blocklist } = await policyFor(cwd);
  // The credit always names the harness, whatever is on the list.
  const own = onScreenText(board).filter(({ text }) => text !== harnessName(board.source.harness));
  const found = own.find(({ text }) => hasBlockedName(text, blocklist));
  if (found) throw new Error(`a name on your blocklist is in this storyboard, at ${found.step}; plan the session again, which leaves it out, or take it out yourself`);
}

/**
 * What the person should know about a storyboard that was just planned.
 * @param abstract they asked for abstract mode themselves, and need not be told.
 */
export function planNotes({ ref, policy }: Opened, { board, invalid }: Project & { invalid?: string }, abstract = false): string[] {
  return [
    ...(invalid ? [`The storyboard that was here before is not a valid one, so it was set aside: ${invalid}`] : []),
    ...(board.mode === "abstract" && !abstract ? [`Abstract mode: ${policy.reason}`] : []),
    ...(policy.isLost && board.mode === "public" ? [`The folder of this session is gone, so Atogaki could not check it for a policy: ${ref.cwd}`] : []),
  ];
}
