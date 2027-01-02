import { duration, schedule, type Phase, type Size, type Slot, type Step, type Storyboard } from "@atogaki/schema/browser";
import type { Casting } from "./cast.js";
import { mix } from "./color.js";
import { Roster, stripRoom } from "./crew.js";
import { clamp, easeInOut, easeOut } from "./math.js";
import { createRng } from "./rng.js";
import { FRAMES, safeArea, safeBottom, type AgentState, type Box, type Course, type Crew, type FileInfo, type FileState, type Frame, type Point, type Scene, type Stop, type World } from "./scene.js";
import type { Theme } from "./theme.js";

/** What the renderer writes into the page next to the storyboard. */
export interface FilmData {
  board: Storyboard;
  size: Size;
  theme: Theme;
  /**
   * Set by pack tests: report hard to read text, and animations that differ
   * from these lists, which are the ones in the packs' manifests.
   */
  strict?: Record<string, Record<string, string[]>>;
  /** Set by pack tests to play certain animations instead of choosing some. */
  cast?: Casting;
  /**
   * The cold opens before the film: one at most, except in pack tests, which
   * play all of them after each other.
   */
  openings?: { id: string; step: string; seconds: number }[];
}

/** How often the camera's path is worked out, per second. */
const CAMERA_RATE = 60;

/** How much closer than the widest view the camera goes while several subagents work. */
const TOGETHER = 1.35;

/** The same for a film that shows them in turn, where only one of them has to be in the picture. */
const IN_TURN = 2.2;

/** Everything that happens to one file. */
interface FileTrack {
  info: FileInfo;
  place: Box;
  changes: { start: number; end: number; added: number; removed: number }[];
  touches: { start: number; end: number; kind: "read" | "edit" }[];
  /** Spans during which a failing check points at it. */
  bad: Slot[];
}

/** A place an agent heads for: a file, or a spot that is not a file. */
interface Waypoint {
  at: number;
  arrive: number;
  target: FileTrack | "home" | "main";
}

interface AgentTrack {
  id: string;
  name: string;
  from: number;
  until: number;
  path: Waypoint[];
}

/** The paths a step visits, in order. */
function pathsOf(step: Step): string[] {
  if (step.action === "read" || step.action === "search") return step.data.paths;
  return step.action === "edit" ? [step.data.path] : [];
}

/** A stable number from 0 to 1 for a string. */
function fraction(text: string): number {
  let value = 7;
  for (let i = 0; i < text.length; i++) value = (Math.imul(value, 31) + text.charCodeAt(i)) >>> 0;
  return (value % 997) / 997;
}

const union = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
};

/**
 * The part of the frame for the code of one of several edits that play at the
 * same time: the lane `lane` out of `of`. In a wide frame they are side by
 * side, and in others below each other. An animation finds its own in
 * `scene.board`. This is for packs that need to know those of the others too.
 *
 * @param inset what panels keep clear of at the top, as in a scene.
 * @param board the part that the world sets aside for code, if it does.
 */
export function codeLane(frame: Frame, inset: number, lane: number, of: number, board?: Box): Box {
  const { width, height, safe } = frame;
  const gap = 24;
  if (!board && width > height) {
    // Narrow enough to leave the files in sight between them.
    const w = Math.min((width - 72 - gap * (of - 1)) / of, width * 0.36);
    const top = Math.max(36, inset);
    const h = Math.min(height * 0.7, height - top - 150);
    return { x: 36 + (lane * (width - 72 - w)) / (of - 1), y: top + 10, w, h };
  }
  // Next to each other the lines would be too short to read here.
  const { x, w } = safeArea(frame);
  const y = safe.y + safe.h * 0.4;
  const room = board ?? { x, y, w, h: safeBottom(frame, 60) - y };
  const h = (room.h - gap * (of - 1)) / of;
  return { ...room, y: room.y + lane * (h + gap), h };
}

/**
 * The story as a function of time.
 *
 * Built once from the storyboard, it can then describe any moment on its
 * own, in any order. That is what a renderer that jumps between frames
 * needs, and it is why nothing here depends on the frame drawn before.
 */
export class Film {
  readonly slots: Slot[];
  readonly duration: number;
  private readonly steps: Scene["steps"];
  readonly board: Storyboard;
  readonly theme: Theme;
  private readonly frame;
  private readonly files: FileTrack[];
  private readonly byPath: Map<string, FileTrack>;
  private readonly agents: AgentTrack[];
  private readonly verdicts: { at: number; ok: boolean }[];
  /** When the film moves on to another phase. */
  private readonly phases: { at: number; name: Phase }[];
  /** Bounds of all files at their largest, in world units. */
  private readonly all: Box;
  /** All subagents, and what they do. */
  private readonly roster: Roster;
  /** Which share of the room for code an edit gets, for edits that play at the same time. */
  private readonly shares: Map<number, { lane: number; of: number }>;
  /** The latest arrangement asked for, since a frame needs it many times. */
  private arranged: { t: number; places: Box[] } = { t: NaN, places: [] };
  private readonly path: { x: number; y: number; zoom: number }[] = [];
  /** The world's own plan for the whole film, if it makes one. */
  private readonly course: Course | undefined;

  constructor(data: FilmData, private readonly world: World, private readonly worldId = "") {
    // The film's own clock starts with its first step, whatever comes before that.
    const { open: _open, ...board } = data.board;
    this.board = board;
    this.theme = data.theme;
    this.frame = FRAMES[data.size];
    this.slots = schedule(board);
    this.duration = duration(board);
    this.steps = board.steps.map((step, index) => ({ step, ...(this.slots[index] as Slot) }));
    this.files = this.trackFiles();
    this.byPath = new Map(this.files.map((file) => [file.info.path, file]));
    this.verdicts = this.judge();
    this.phases = this.trackPhases();
    this.roster = new Roster(this.board, this.slots, this.theme);
    this.shares = this.shareRoom();
    this.agents = this.trackAgents();
    this.course = world.course?.({
      frame: this.frame, theme: this.theme, rng: createRng(this.board.seed, 502),
      steps: this.steps, stops: this.stops(), files: this.files.map((file) => file.info), duration: this.duration,
    });
    this.all = this.files.length
      ? union(this.files.map((file) => world.box(file.place, Math.max(file.info.before, file.info.after), file.info)))
      : { x: -200, y: -200, w: 400, h: 400 };
    if (!this.course) this.planCamera();
  }

  /**
   * Gives edits that play at the same time a lane each, so that their code is
   * side by side and not on top of each other. All edits that overlap, also
   * by way of others, get the same number of lanes and keep their size.
   */
  private shareRoom(): Map<number, { lane: number; of: number }> {
    const shares = new Map<number, { lane: number; of: number }>();
    if (this.world.scroll || this.board.mode === "abstract") return shares;
    const edits = this.board.steps.flatMap((step, index) => (step.action === "edit" && step.data.lines.length > 0 ? [{ index, ...(this.slots[index] as Slot) }] : []));
    let group: { index: number; lane: number }[] = [];
    let ends: number[] = [];
    const close = () => {
      if (ends.length > 1) for (const { index, lane } of group) shares.set(index, { lane, of: ends.length });
      [group, ends] = [[], []];
    };
    for (const { index, start, end } of edits) {
      if (ends.every((other) => other <= start + 0.01)) close();
      const free = ends.findIndex((other) => other <= start + 0.01);
      const lane = free < 0 ? ends.length : free;
      ends[lane] = end;
      group.push({ index, lane });
    }
    close();
    return shares;
  }

  /** The part of the frame for the code of a step, if it shares the room with others. */
  boardFor(index: number, { board, inset }: Scene): Box | undefined {
    const share = this.shares.get(index);
    if (!share) return undefined;
    return codeLane(this.frame, inset, share.lane, share.of, board);
  }

  /** Every visit and every change on the side, in order of time. */
  private stops(): Stop[] {
    return this.board.steps
      .flatMap((step, index): Stop[] => {
        const { start, end } = this.slots[index] as Slot;
        const also = step.also ?? [];
        const at = (share: number) => start + (end - start) * (0.1 + (0.5 * share) / also.length);
        return [
          ...this.visits(index).map((visit): Stop => ({ path: visit.track.info.path, step: index, kind: step.action as "read", start: visit.start, end: visit.end })),
          ...also.map(({ path }, nth): Stop => ({ path, step: index, kind: "also", start: at(nth), end: at(nth + 1) })),
        ];
      })
      .sort((a, b) => a.start - b.start);
  }

  /** When each visit of a step starts and ends: its time, shared evenly. */
  visits(index: number): { track: FileTrack; start: number; end: number }[] {
    const { start, end } = this.slots[index] as Slot;
    const paths = pathsOf(this.board.steps[index] as Step);
    // Matches of a search light up one after another in its second half.
    const from = (this.board.steps[index] as Step).action === "search" ? start + (end - start) * 0.4 : start;
    const each = (end - from) / Math.max(1, paths.length);
    return paths.map((path, at) => ({ track: this.byPath.get(path) as FileTrack, start: from + at * each, end: from + (at + 1) * each }));
  }

  private trackFiles(): FileTrack[] {
    const order: string[] = [];
    const created = new Set<string>();
    const changed = new Map<string, FileTrack["changes"]>();
    const note = (path: string) => {
      if (!order.includes(path)) order.push(path);
    };
    const standing = new Map((this.board.repo ?? []).map((file) => [file.path, file.lines]));
    for (const [index, step] of this.board.steps.entries()) {
      const { start, end } = this.slots[index] as Slot;
      pathsOf(step).forEach(note);
      const changes = [...(step.action === "edit" ? [step.data] : []), ...(step.also ?? [])];
      for (const [nth, change] of changes.entries()) {
        const known = order.includes(change.path) && changed.has(change.path);
        note(change.path);
        if (change.created && !known && !standing.has(change.path)) created.add(change.path);
        const late = nth === 0 && step.action === "edit" ? 0.2 : 0.1 + (0.5 * nth) / changes.length;
        const span = { start: start + (end - start) * late, end: end + 0.1, added: change.added, removed: change.removed };
        changed.set(change.path, [...(changed.get(change.path) ?? []), span]);
      }
    }
    const used = new Set(order);
    for (const path of standing.keys()) note(path);
    const folder = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
    const groups = [...new Set(order.map(folder))];
    const infos = order.map((path, index): FileInfo => {
      const changes = changed.get(path) ?? [];
      const added = changes.reduce((sum, change) => sum + change.added, 0);
      const removed = changes.reduce((sum, change) => sum + change.removed, 0);
      // The size of a file that was already there is often not recorded; then it gets a plausible one.
      const before = created.has(path) ? 0 : standing.get(path) ?? 12 + Math.round(fraction(path) ** 2 * 320) + removed;
      const dir = folder(path);
      const name = path.slice(path.lastIndexOf("/") + 1);
      return { path, name, dir, index, group: groups.indexOf(dir), created: created.has(path), before, after: Math.max(4, before + added - removed), idle: !used.has(path) };
    });
    const places = this.world.layout(infos, { frame: this.frame, theme: this.theme, rng: createRng(this.board.seed, 501) });
    const tracks = infos.map((info, index): FileTrack => ({ info, place: places[index] as Box, changes: changed.get(info.path) ?? [], touches: [], bad: [] }));
    const find = new Map(tracks.map((track) => [track.info.path, track]));
    for (const [index, step] of this.board.steps.entries()) {
      const { start, end } = this.slots[index] as Slot;
      const paths = pathsOf(step);
      const from = step.action === "search" ? start + (end - start) * 0.4 : start;
      const each = (end - from) / Math.max(1, paths.length);
      for (const [at, path] of paths.entries()) {
        find.get(path)?.touches.push({ start: from + at * each, end: from + (at + 1) * each, kind: step.action === "edit" ? "edit" : "read" });
      }
      for (const change of step.also ?? []) find.get(change.path)?.touches.push({ start: start + (end - start) * 0.3, end, kind: "edit" });
    }
    return tracks;
  }

  /**
   * Finds when checks pass and fail, and marks the files a failure is about:
   * those changed since the last pass. Each is cleared by its next edit, or
   * by the pass that ends the trouble.
   */
  private judge(): { at: number; ok: boolean }[] {
    const verdicts: { at: number; ok: boolean }[] = [];
    let suspects: FileTrack[] = [];
    const open = new Map<FileTrack, Slot>();
    for (const [index, step] of this.board.steps.entries()) {
      const { start, end } = this.slots[index] as Slot;
      if (step.action === "edit") {
        const track = this.byPath.get(step.data.path) as FileTrack;
        const slot = open.get(track);
        if (slot) slot.end = end;
        open.delete(track);
        suspects = [track, ...suspects.filter((other) => other !== track)].slice(0, 4);
      }
      if (step.action === "end" && step.data.ok) for (const slot of open.values()) slot.end = start;
      if (step.action !== "run") continue;
      const isCheck = ["test", "build", "lint"].includes(step.data.class);
      const at = start + (end - start) * 0.45;
      if (!step.data.ok) {
        verdicts.push({ at, ok: false });
        if (!isCheck) continue;
        for (const track of suspects) {
          if (open.has(track)) continue;
          const slot = { start: at, end: this.duration };
          track.bad.push(slot);
          open.set(track, slot);
        }
      } else if (isCheck) {
        verdicts.push({ at, ok: true });
        for (const slot of open.values()) slot.end = at;
        open.clear();
        suspects = [];
      }
    }
    return verdicts;
  }

  private trackPhases(): { at: number; name: Phase }[] {
    const phases: { at: number; name: Phase }[] = [];
    for (const { step, start } of this.steps) if (step.phase && step.phase !== phases.at(-1)?.name) phases.push({ at: start, name: step.phase });
    return phases;
  }

  private trackAgents(): AgentTrack[] {
    const opening = this.board.steps[0]?.action === "prompt" ? (this.slots[0] as Slot).end : 0.3;
    const main: AgentTrack = { id: "main", name: "", from: opening - 0.15, until: this.duration + 1, path: [{ at: -1, arrive: 0, target: "home" }] };
    const agents = new Map([["main", main]]);
    for (const [index, step] of this.board.steps.entries()) {
      const { end } = this.slots[index] as Slot;
      if (step.action === "spawn") {
        for (const { id, name } of step.data.agents) agents.set(id, { id, name, from: end - step.seconds * 0.5, until: end, path: [{ at: -1, arrive: 0, target: "main" }] });
      }
      const agent = agents.get(step.agent) ?? main;
      // Search results light up without the agent going there.
      const visits = step.action === "search" ? [] : this.visits(index);
      for (const { track, start, end: leave } of visits) {
        agent.path.push({ at: start, arrive: start + Math.min(0.32, (leave - start) * 0.55), target: track });
      }
      if (step.action === "end" || step.action === "commit") agent.path.push({ at: this.slots[index]?.start ?? 0, arrive: (this.slots[index]?.start ?? 0) + Math.min(0.6, step.seconds * 0.6), target: "home" });
      if (agent !== main) agent.until = end;
    }
    for (const agent of agents.values()) {
      if (agent === main) continue;
      const acts = this.roster.acts.get(agent.id) ?? [];
      const own = acts.filter((act) => act.own);
      // Between its own steps it goes wherever it was at work meanwhile.
      for (const act of acts) {
        const track = act.action === "read" || act.action === "edit" ? this.byPath.get(act.text) : undefined;
        if (act.own || !track || own.some(({ start, end }) => act.start < end && start < act.end)) continue;
        agent.path.push({ at: act.start, arrive: act.start + Math.min(0.32, (act.end - act.start) * 0.55), target: track });
      }
      agent.path.sort((a, b) => a.at - b.at);
      agent.until = Math.max(agent.until, ...acts.map((act) => act.end));
      agent.path.push({ at: agent.until, arrive: agent.until + 0.45, target: "main" });
      agent.until += 0.45;
    }
    return [...agents.values()];
  }

  private linesAt(track: FileTrack, t: number): number {
    const lines = track.changes.reduce((sum, change) => sum + (change.added - change.removed) * easeInOut((t - change.start) / (change.end - change.start)), track.info.before);
    return Math.max(track.info.before === 0 && lines < 0.5 ? 0 : 3, lines);
  }

  /** 0 until a created file appears, then 1. */
  private bornAt({ info, changes }: FileTrack, t: number): number {
    return info.created ? easeOut((t - (changes[0]?.start ?? 0)) / 0.35) : 1;
  }

  private placeAt(track: FileTrack, t: number): Box {
    if (this.course) return this.course.place(track.info, t);
    if (!this.world.arrange) return track.place;
    if (this.arranged.t !== t) {
      const places = this.world.arrange(this.files.map((file) => file.info), this.files.map((file) => this.bornAt(file, t)), this.files.map((file) => file.place));
      this.arranged = { t, places };
    }
    return this.arranged.places[track.info.index] as Box;
  }

  private boxAt(track: FileTrack, t: number): Box {
    return this.world.box(this.placeAt(track, t), this.linesAt(track, t), track.info);
  }

  /** Where an agent stands at a waypoint, in world units. */
  private spot(target: Waypoint["target"], t: number): Point {
    if (target === "main") return this.agentPoint(this.agents[0] as AgentTrack, t);
    if (target === "home" && this.world.travel === "hop" && this.files.length > 0) return this.spot(this.center(), t);
    if (target === "home") return { x: this.all.x + this.all.w / 2, y: this.all.y + this.all.h * 0.12 };
    const box = this.boxAt(target, t);
    return { x: box.x + box.w / 2, y: box.y - (this.world.hover ?? 0) };
  }

  /** The file closest to the middle: where an agent that cannot fly waits. */
  private center(): FileTrack {
    const [x, y] = [this.all.x + this.all.w / 2, this.all.y + this.all.h / 2];
    const far = ({ place, info }: FileTrack) => Math.abs(place.x + place.w / 2 - x) + Math.abs(place.y - y) + (info.created ? 1e6 : 0);
    return this.files.reduce((best, track) => (far(track) < far(best) ? track : best));
  }

  private agentPoint(agent: AgentTrack, t: number): Point {
    if (this.course) return this.course.agent(agent.id, t);
    const at = Math.max(0, agent.path.findLastIndex((point) => point.at <= t));
    const point = agent.path[at] as Waypoint;
    const to = this.spot(point.target, t);
    const before = agent.path[at - 1];
    if (!before || t >= point.arrive) return to;
    const from = this.spot(before.target, t);
    const k = easeInOut((t - point.at) / (point.arrive - point.at));
    const lift = Math.min(180, Math.hypot(to.x - from.x, to.y - from.y) * (this.world.travel === "hop" ? 0.45 : 0.18));
    return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k - Math.sin(k * Math.PI) * lift };
  }

  /** Pixels at the top that are not for panels: above the safe part, and what the overview of a team takes up. */
  private insetAt(crew: Crew | undefined): number {
    const { y } = this.frame.safe;
    return crew ? y + crew.presence * Math.max(0, (this.world.crew?.room ?? stripRoom)(this.frame, crew.members.length) - y) : y;
  }

  /** What the camera should have in view at a moment, and how close it may be. */
  private aim(t: number): { x: number; y: number; zoom: number } {
    const crew = this.roster.at(t);
    const inset = this.insetAt(crew);
    const { width, safe } = this.frame;
    const floor = safe.y + safe.h;
    const height = floor - inset;
    /** How far the middle of what is free between two heights is below that of the frame. */
    const lower = (from: number, to: number) => (from - (this.frame.height - to)) / 2;
    if (this.world.scroll) return { x: width / 2, y: this.scrollTo(t, this.world.scroll), zoom: 1 };
    const { near, far } = this.world.zoom;
    const fit = (box: Box, room: number) => Math.min((width * room) / box.w, (height * room) / box.h);
    const wide = clamp(fit(this.all, 0.8), far, near);
    const center = { x: this.all.x + this.all.w / 2, y: this.all.y + this.all.h / 2 };
    const active = this.slots.flatMap((slot, index) => (slot.start <= t && t < slot.end ? [index] : []));
    const boxes = active.flatMap((index) => (this.board.steps[index]?.action === "search" ? [] : this.visits(index).filter((visit) => visit.end > t).slice(0, 2).map((visit) => this.boxAt(visit.track, t))));
    if (boxes.length === 0) return { x: center.x, y: center.y - lower(inset, floor) / wide, zoom: wide };
    const box = union(boxes);
    const close = active.some((index) => this.board.steps[index]?.spotlight) ? near : near * 0.72;
    // Never so close that the rest of the scene is out of sight.
    const shelf = this.shelf(active, inset, floor);
    const alone = Math.max(wide, Math.min(close, fit({ ...box, w: box.w + 80, h: box.h + 80 }, 0.62 * (shelf ? (shelf - inset) / height : 1))));
    // While a team is at work, it stays far enough away to see the others too.
    const zoom = alone + (Math.min(alone, wide * (this.board.inTurn ? IN_TURN : TOGETHER)) - alone) * (crew?.presence ?? 0);
    // In a square frame the code is at the bottom, which already leaves the top half to the file.
    const down = shelf ? lower(inset, shelf) / zoom : width > this.frame.height ? inset / 2 / zoom : 0;
    return { x: box.x + box.w / 2, y: box.y + box.h * 0.45 - down, zoom };
  }

  /**
   * Where the room for a file ends in an upright frame, or nothing in others.
   * There is enough of it to have the code of an edit below the file, and not
   * over it. Without code, the file has all of the safe part.
   */
  private shelf(active: number[], inset: number, floor: number): number | undefined {
    if (this.frame.width >= this.frame.height) return undefined;
    const isCode = active.some((index) => {
      const step = this.board.steps[index] as Step;
      return step.action === "edit" && step.data.lines.length > 0 && this.board.mode !== "abstract";
    });
    if (!isCode) return floor;
    // Edits side by side take more of the frame, from where `codeLane` puts the first.
    return active.some((index) => this.shares.has(index)) ? this.frame.safe.y + this.frame.safe.h * 0.4 : inset + (floor - inset) * 0.5;
  }

  /** The middle of the view in a scrolling world: the file in use, as far as the list allows. */
  private scrollTo(t: number, margins: NonNullable<World["scroll"]>): number {
    const middle = this.frame.height / 2;
    const top = this.frame.safe.y + margins.top;
    const bottom = this.frame.height - safeBottom(this.frame, 0) + margins.bottom;
    if (this.files.length === 0) return middle - top;
    const list = union(this.files.map((track) => this.boxAt(track, t)));
    const index = this.board.steps.findLastIndex((step, at) => step.action !== "search" && pathsOf(step).length > 0 && (this.slots[at] as Slot).start <= t);
    const visit = index < 0 ? undefined : this.visits(index).findLast((item) => item.start <= t);
    const box = visit ? this.boxAt(visit.track, t) : list;
    const first = middle - top;
    return clamp(visit ? box.y + box.h / 2 : first, first, Math.max(first, list.y + list.h - middle + bottom));
  }

  /**
   * Works out the camera's path ahead of time: a spring that chases whatever
   * is going on, looking slightly ahead. Fast steps come out as one flowing
   * move instead of a series of jumps.
   */
  private planCamera(): void {
    const state = this.aim(0);
    const speed = { x: 0, y: 0, zoom: 0 };
    const step = 1 / CAMERA_RATE;
    for (let at = 0; at <= Math.ceil((this.duration + 1) * CAMERA_RATE); at++) {
      const goal = this.aim(Math.min(this.duration - 0.01, at * step + 0.12));
      for (const [key, stiff] of [["x", 7.5], ["y", 7.5], ["zoom", 5]] as const) {
        speed[key] += (stiff * stiff * (goal[key] - state[key]) - 2 * stiff * speed[key]) * step;
        state[key] += speed[key] * step;
      }
      this.path.push({ ...state });
    }
  }

  private cameraAt(t: number): { x: number; y: number; zoom: number } {
    if (this.course) return { ...this.course.camera(t) };
    const at = clamp(t * CAMERA_RATE, 0, this.path.length - 1.001);
    const [a, b] = [this.path[Math.floor(at)], this.path[Math.floor(at) + 1]] as [Scene["camera"], Scene["camera"]];
    const k = at % 1;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, zoom: a.zoom + (b.zoom - a.zoom) * k };
  }

  private fileAt(track: FileTrack, t: number, view: (box: Box) => Box): FileState {
    const { info, changes, touches, bad } = track;
    const place = this.placeAt(track, t);
    const lines = this.linesAt(track, t);
    const box = this.world.box(place, lines, info);
    const past = touches.filter((touch) => touch.start <= t);
    const last = past.at(-1);
    const change = changes.findLast((item) => item.start <= t);
    const trouble = bad.reduce((most, slot) => Math.max(most, easeOut((t - slot.start) / 0.25) * (1 - easeOut((t - slot.end) / 0.35))), 0);
    return {
      ...info,
      place,
      box,
      view: view(box),
      lines,
      born: this.bornAt(track, t),
      seen: past.length === 0 ? 0 : easeOut((t - (past[0]?.start ?? 0)) / 0.4),
      heat: !last ? 0 : t <= last.end ? easeOut((t - last.start) / 0.15) : Math.exp(-(t - last.end) / 0.9),
      touch: last?.kind ?? "none",
      fresh: !change ? 0 : change.added * easeInOut((t - change.start) / (change.end - change.start)) * (t <= change.end ? 1 : Math.exp(-(t - change.end) / 1.4)),
      bad: trouble,
    };
  }

  /** Describes one moment. `shake` moves the camera and `dark` dims the light. */
  at(t: number, effect: { shake: Point; dark: number } = { shake: { x: 0, y: 0 }, dark: 0 }): Scene {
    const { width, height } = this.frame;
    const camera = this.cameraAt(t);
    camera.x -= effect.shake.x / camera.zoom;
    camera.y -= effect.shake.y / camera.zoom;
    const toScreen = (point: Point) => ({ x: (point.x - camera.x) * camera.zoom + width / 2, y: (point.y - camera.y) * camera.zoom + height / 2 });
    const view = (box: Box) => ({ ...toScreen(box), w: box.w * camera.zoom, h: box.h * camera.zoom });
    const files = this.files.map((track) => this.fileAt(track, t, view));
    const verdict = this.verdicts.findLast((item) => item.at <= t);
    const mood = verdict ? (verdict.ok ? 1 : -1) * easeOut((t - verdict.at) / 0.2) * Math.exp(-Math.max(0, t - verdict.at - 0.3) / 0.9) : 0;
    const phase = this.phases.findLast((item) => item.at <= t);
    const progress = clamp(t / this.duration);
    const trouble = files.reduce((most, file) => Math.max(most, file.bad), 0);
    const light = clamp(easeInOut(progress) * (1 - 0.35 * trouble) - effect.dark);
    const { start, finish } = this.theme;
    const scenery = Object.fromEntries(Object.keys(start).map((key) => [key, mix(start[key as "sky"], finish[key as "sky"], light)])) as unknown as Scene["scenery"];
    const crew = this.roster.at(t);
    const inset = this.insetAt(crew);
    const agentAt = (agent: AgentTrack, time: number) => toScreen(this.agentPoint(agent, time));
    const agents = this.agents.map((agent): AgentState => {
      const here = agentAt(agent, t);
      const past = agentAt(agent, t - 0.05);
      const next = agent.path.findLast((point) => point.at <= t);
      const color = this.roster.color(agent.id);
      return {
        id: agent.id,
        name: agent.name,
        ...here,
        ...(color ? { color } : {}),
        presence: easeOut((t - agent.from) / 0.3) * (1 - easeOut((t - agent.until + 0.2) / 0.2)),
        vx: (here.x - past.x) / 0.05,
        vy: (here.y - past.y) / 0.05,
        moving: this.course ? Math.abs(this.agentPoint(agent, t).x - this.agentPoint(agent, t - 0.05).x) > 2 : next !== undefined && t < next.arrive,
      };
    });
    const index = new Map(files.map((file) => [file.path, file]));
    return {
      abstract: this.board.mode === "abstract",
      world: this.worldId,
      steps: this.steps,
      t, duration: this.duration, progress, frame: this.frame, theme: this.theme, scenery, light, mood, camera, inset, files, agents,
      ...(phase ? { phase: { name: phase.name, age: t - phase.at } } : {}),
      ...(crew ? { crew } : {}),
      ...(this.course ? { course: this.course } : {}),
      ...(this.world.board ? { board: this.world.board(this.frame, inset) } : {}),
      file: (path) => index.get(path),
      agentAt: (id, time) => agentAt(this.agents.find((agent) => agent.id === id) ?? (this.agents[0] as AgentTrack), time),
    };
  }
}
