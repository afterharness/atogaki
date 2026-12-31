import { createHash } from "node:crypto";
import { Catalog, detail, home, importReels, probe, type Reel } from "@atogaki/library";
import { resolvePack, resolveTheme } from "@atogaki/render";
import { onScreenText, schedule, type Storyboard } from "@atogaki/schema";

/**
 * Fingerprint of the work a storyboard shows, whatever its look or timing.
 * The source counts too, because abstract storyboards of different sessions
 * can have the same few words on screen. The credit does not, so that reels
 * from before there was one still belong with new looks of the same work.
 */
function workOf(board: Storyboard): string {
  const text = onScreenText(board).filter((item) => item.step !== "credit").map((item) => item.text);
  const { models: _models, ...source } = board.source;
  return createHash("sha256").update(JSON.stringify([source, board.mode, text])).digest("hex").slice(0, 12);
}

/**
 * Adds a video that was just rendered to the library, with a copy of what its
 * storyboard said.
 * @param board the storyboard as it was drawn: styled, and with hidden text
 * already hidden, so the library never holds more than the video shows. Packs
 * and themes go in by name, since the paths of folders are nobody's business
 * when the library is shown to others.
 * @param storyboard the saved version that holds this storyboard.
 */
export async function recordReel(board: Storyboard, file: string, storyboard?: Reel["storyboard"]): Promise<Reel> {
  const slots = schedule(board);
  const [pack, joining] = await Promise.all([resolvePack(board.pack), Promise.all((board.with ?? []).map((name) => resolvePack(name)))]);
  const theme = board.theme ? (await resolveTheme(board.theme, [pack, ...joining])).theme.id : null;
  const packs = [pack, ...joining].flatMap(({ id, version }) => (version ? [{ name: id, version }] : []));
  return new Catalog(home()).add({
    ...(await probe(file)),
    title: board.title.slice(0, 200) || "Untitled",
    file,
    created: new Date().toISOString(),
    pack: pack.id,
    with: joining.map((item) => item.id),
    theme,
    cut: board.cut,
    tier: board.tier,
    mode: board.mode,
    harness: board.source.harness,
    ...(board.source.models ? { models: board.source.models } : {}),
    commit: board.source.commit ?? null,
    work: workOf(board),
    beats: board.steps.map((step, index) => ({
      start: slots[index]?.start ?? 0,
      seconds: step.seconds,
      action: step.action,
      agent: step.agent,
      text: detail(step),
      ...(step.spotlight ? { spotlight: true } : {}),
    })),
    packs,
    ...(storyboard ? { storyboard } : {}),
  });
}

/** Adds videos that were rendered before there was a library. */
export const addToLibrary = (paths: string[], pack?: string) => importReels(new Catalog(home()), paths, pack ? { pack } : {});
