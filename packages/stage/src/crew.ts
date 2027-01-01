import type { Deed, Slot, Storyboard } from "@atogaki/schema/browser";
import { fade } from "./color.js";
import { measure, rounded, shortName, write } from "./draw.js";
import { clamp, easeInOut, easeOut, part } from "./math.js";
import { safeArea, type Box, type Brush, type Crew, type CrewMember, type Frame, type Scene } from "./scene.js";
import type { Theme } from "./theme.js";

/** Seconds the overview takes to come and go. */
const FADE = 0.35;

/** Seconds it stays after the last subagent is done, if nothing else needs the frame. */
const HOLD = 0.5;

/** One thing a subagent does, with its time in the film. */
export interface Act extends Slot {
  action: Deed["action"];
  text: string;
  ok?: boolean | undefined;
  added: number;
  removed: number;
  /** Whether it is a step of the film, and not only something that happens meanwhile. */
  own: boolean;
}

/** Subagents that are at work at the same time. */
interface Team extends Slot {
  members: { id: string; name: string; index: number; from: number; acts: Act[] }[];
}

/**
 * Everything each subagent does, in order of time: the steps it has in the
 * film, and between them what it does while the film shows somebody else.
 */
function actsOf(board: Storyboard, slots: Slot[]): Map<string, Act[]> {
  const all = new Map<string, Act[]>();
  for (const step of board.steps) if (step.action === "spawn") for (const { id } of step.data.agents) all.set(id, []);
  for (const [index, step] of board.steps.entries()) {
    const { start, end } = slots[index] as Slot;
    const plain = { added: 0, removed: 0, own: true };
    const own = all.get(step.agent);
    const add = (action: Act["action"], text: string, over: Partial<Act> = {}) => own?.push({ start, end, action, text, ...plain, ...over });
    if (step.action === "read") {
      const each = (end - start) / step.data.paths.length;
      for (const [nth, path] of step.data.paths.entries()) add("read", path, { start: start + nth * each, end: start + (nth + 1) * each });
    }
    if (step.action === "search") add("search", step.data.query);
    if (step.action === "edit") add("edit", step.data.path, { added: step.data.added, removed: step.data.removed });
    if (step.action === "run") add("run", step.data.command, { ok: step.data.ok });
    if (step.action === "web") add("web", step.data.host);
    if (step.action === "commit") add("commit", step.data.subject);
    for (const [id, deeds] of Map.groupBy(step.meanwhile ?? [], (deed) => deed.agent)) {
      const each = (end - start) / deeds.length;
      for (const [nth, { action, text, ok, added = 0, removed = 0 }] of deeds.entries()) {
        all.get(id)?.push({ start: start + nth * each, end: start + (nth + 1) * each, action, text, ok, added, removed, own: false });
      }
    }
  }
  for (const acts of all.values()) acts.sort((a, b) => a.start - b.start);
  return all;
}

/**
 * Follows all subagents of a film at once. It knows, for any moment, which of
 * them are around and what each is doing, whoever the film is showing.
 */
export class Roster {
  readonly acts: Map<string, Act[]>;
  private readonly teams: Team[];
  /** Prompts, which have the frame to themselves. */
  private readonly prompts: Slot[];

  constructor(board: Storyboard, slots: Slot[], private readonly theme: Theme) {
    this.acts = actsOf(board, slots);
    this.prompts = slots.filter((_, index) => board.steps[index]?.action === "prompt");
    const ending = board.steps.findIndex((step) => step.action === "end");
    const latest = slots[ending]?.start ?? Infinity;
    const teams: Team[] = [];
    let index = 0;
    for (const [at, step] of board.steps.entries()) {
      if (step.action !== "spawn") continue;
      const { start, end } = slots[at] as Slot;
      const members = step.data.agents.map(({ id, name }) => ({ id, name, index: index++, from: (start + end) / 2, acts: this.acts.get(id) ?? [] }));
      const until = Math.max(end, ...members.flatMap(({ acts }) => acts.map((act) => act.end)));
      const team = teams.at(-1);
      if (team && (start + end) / 2 < team.end) {
        team.members.push(...members);
        team.end = Math.max(team.end, until);
      } else teams.push({ start: (start + end) / 2, end: until, members });
    }
    // One subagent on its own is what the film shows anyway.
    this.teams = teams.filter((team) => team.members.length > 1);
    for (const [at, team] of this.teams.entries()) {
      team.end += HOLD;
      // It does not leave in the middle of an edit, as the code would jump to its new place.
      for (const [nth, slot] of slots.entries()) if (board.steps[nth]?.action === "edit" && slot.start < team.end && team.end < slot.end) team.end = slot.end;
      team.end = Math.min(team.end, latest, (this.teams[at + 1]?.start ?? Infinity) - FADE);
    }
  }

  /** The color that stands for a subagent, or nothing for the main agent. */
  color(id: string): string | undefined {
    const index = [...this.acts.keys()].indexOf(id);
    return index < 0 ? undefined : (this.theme.colors.files[index % this.theme.colors.files.length] as string);
  }

  /** Who is around at a moment, or nothing when no team is at work. */
  at(t: number): Crew | undefined {
    const team = this.teams.find(({ start, end }) => t > start && t < end + FADE);
    if (!team) return undefined;
    const asked = this.prompts.reduce((most, { start, end }) => Math.max(most, Math.min(part(t, start, start + 0.2), 1 - part(t, end, end + 0.2))), 0);
    const presence = Math.min(easeInOut((t - team.start) / FADE), 1 - easeInOut((t - team.end) / FADE)) * (1 - asked);
    if (presence <= 0) return undefined;
    return { presence, start: team.start, end: team.end, members: team.members.map((member) => this.member(member, t)) };
  }

  private member({ id, name, index, from, acts }: Team["members"][number], t: number): CrewMember {
    const past = acts.filter((act) => act.start <= t);
    const now = past.findLast((act) => act.own && t < act.end) ?? past.at(-1);
    const sum = (key: "added" | "removed") => past.reduce((total, act) => total + act[key] * easeInOut(part(t, act.start, act.end)), 0);
    const last = Math.max(-1, ...acts.map((act) => act.end));
    return {
      id, name, index,
      color: this.color(id) as string,
      presence: easeOut((t - from) / 0.3),
      ...(now ? { now: { action: now.action, text: now.text, ok: now.ok, p: part(t, now.start, now.end), age: t - now.start } } : {}),
      done: last < 0 ? 0 : easeOut((t - last) / 0.25),
      added: sum("added"),
      removed: sum("removed"),
      past: past.map(({ start, end, action, ok }) => ({ start, end: Math.min(end, t), action, ok })),
    };
  }
}

/** The color for a kind of action, the same in every overview. */
export function deedColor({ colors }: Theme, action: Deed["action"], ok?: boolean): string {
  if (ok === false) return colors.bad;
  return action === "edit" || action === "commit" ? colors.good : action === "run" ? colors.agent : colors.look;
}

/** A deed in one line. Files go by their name, as their folders seldom fit. */
export const deedText = ({ action, text }: { action: Deed["action"]; text: string }): string => (action === "read" || action === "edit" ? shortName(text) : text);

/**
 * Fits the names of a team to a width. Names that start alike, such as
 * "Build the server" and "Build the page", lose the words they share first,
 * since the rest is what tells them apart.
 */
export function crewNames(names: string[], max: number): string[] {
  const words = names.map((name) => name.split(" "));
  let shared = 0;
  while (names.length > 1 && words.every((list) => list.length > shared + 1 && list[shared] === words[0]?.[shared])) shared++;
  const long = names.some((name) => name.length > max);
  return names.map((name, index) => {
    const short = long && shared > 0 ? `…${(words[index] as string[]).slice(shared).join(" ")}` : name;
    return short.length <= max ? short : `${short.slice(0, Math.max(1, max - 1))}…`;
  });
}

/** `+38 −2`, or nothing without a change. */
export function crewLines({ added, removed }: Pick<CrewMember, "added" | "removed">): string {
  const [more, less] = [Math.round(added), Math.round(removed)];
  return `${more ? `+${more.toLocaleString("en-US")}` : ""}${more && less ? " " : ""}${less ? `−${less.toLocaleString("en-US")}` : ""}`;
}

/** Shows whether a subagent is at work or done: a turning arc, or a check mark. */
export function crewSign(g: Brush, scene: Scene, { done, color, now }: CrewMember, x: number, y: number, size: number): void {
  g.save();
  g.lineWidth = size * 0.17;
  g.lineCap = "round";
  g.lineJoin = "round";
  if (now && done < 1) {
    g.beginPath();
    g.arc(x, y, size * 0.4, scene.t * 6, scene.t * 6 + Math.PI * 1.4);
    g.strokeStyle = fade(color, 1 - done);
    g.stroke();
  }
  if (!now) {
    g.beginPath();
    g.arc(x, y, size * 0.24, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
  }
  if (done > 0) {
    g.beginPath();
    g.moveTo(x - size * 0.42, y);
    g.lineTo(x - size * 0.12, y + size * 0.34);
    g.lineTo(x + size * 0.45, y - size * 0.36);
    g.strokeStyle = fade(scene.theme.colors.good, done);
    g.stroke();
  }
  g.restore();
}

/** What a subagent has done so far, as marks on a line that runs over the team's whole time. */
export function crewTrack(g: Brush, scene: Scene, crew: Crew, member: CrewMember, box: Box): void {
  const at = (t: number) => box.x + box.w * part(t, crew.start, crew.end);
  g.fillStyle = fade(scene.theme.colors.mutedOnPanel, 0.25);
  g.fillRect(box.x, box.y, box.w, box.h);
  for (const { start, end, action, ok } of member.past) {
    g.fillStyle = deedColor(scene.theme, action, ok);
    g.fillRect(at(start), box.y, Math.max(2, at(end) - at(start) - 2), box.h);
  }
}

/** Splits an area into a cell for every member, row by row. */
export function crewCells(box: Box, count: number, columns: number, gap = 12): Box[] {
  const rows = Math.ceil(count / columns);
  const [w, h] = [(box.w - gap * (columns - 1)) / columns, (box.h - gap * (rows - 1)) / rows];
  return Array.from({ length: count }, (_, index) => ({ x: box.x + (index % columns) * (w + gap), y: box.y + Math.floor(index / columns) * (h + gap), w, h }));
}

/**
 * What one member is doing, in two lines and a track: its name, then the
 * action with the lines it has changed so far. The caller draws the backing.
 */
export function crewEntry(g: Brush, scene: Scene, crew: Crew, member: CrewMember, name: string, box: Box, size = 22): void {
  const { colors } = scene.theme;
  const left = box.x + size * 1.9;
  const right = box.x + box.w - size * 0.7;
  const [first, second] = [box.y + box.h * 0.27, box.y + box.h * 0.63];
  crewSign(g, scene, member, box.x + size, first, size * 0.9);
  write(g, scene, name, left, first, { size, color: colors.onPanel, weight: 800 });
  const lines = crewLines(member);
  if (lines) write(g, scene, lines, right, second, { size, color: colors.good, align: "right" });
  if (member.now) {
    const room = Math.floor((right - left - (lines ? measure(g, scene, lines, { size, color: colors.good }) + size : 0)) / (size * 0.6));
    const text = deedText(member.now);
    const color = member.done > 0.5 ? colors.mutedOnPanel : deedColor(scene.theme, member.now.action, member.now.ok);
    write(g, scene, text.length <= room ? text : `${text.slice(0, Math.max(1, room - 1))}…`, left, second, { size, color, alpha: 0.35 + 0.65 * easeOut(member.now.age / 0.15) });
  }
  crewTrack(g, scene, crew, member, { x: left, y: box.y + box.h - 11, w: right - left, h: 5 });
}

/** An upright frame is narrow but has rows to spare, so its cells get half of the width. */
const columnsOf = ({ width, height }: Frame, count: number) => (width > height ? (count <= 4 ? count : count <= 6 ? 3 : 4) : width < height || count === 4 ? Math.min(count, 2) : Math.min(count, 3));

const CELL = 84;

/** Height of a cell with a single line in it. */
const SLIM = 46;

/** Whether the strip has one line for each subagent. In a square or upright frame, the room for two lines each is better spent on the world and the code. */
const isSlim = ({ width, height }: Frame, count: number) => width <= height && count > 2;

const cellOf = (frame: Frame, count: number) => (isSlim(frame, count) ? SLIM : CELL);

/** Height of the strip that `crewStrip` draws, with the space around it. */
export const stripRoom = (frame: Frame, count: number): number => safeArea(frame, 28).y + Math.ceil(count / columnsOf(frame, count)) * (cellOf(frame, count) + 12);

/** Room for the lines that a subagent has added, next to its name. */
const COUNT = "+10,000".length;

/** One member in a single line: its name and the lines it has added, over its track. */
function crewLine(g: Brush, scene: Scene, crew: Crew, member: CrewMember, name: string, box: Box, size: number): void {
  const { colors } = scene.theme;
  const [left, right, y] = [box.x + size * 1.9, box.x + box.w - size * 0.7, box.y + box.h * 0.43];
  crewSign(g, scene, member, box.x + size, y, size * 0.9);
  write(g, scene, name, left, y, { size, color: colors.onPanel, weight: 800 });
  const lines = crewLines({ added: member.added, removed: 0 });
  if (lines) write(g, scene, lines, right, y, { size, color: colors.good, align: "right" });
  crewTrack(g, scene, crew, member, { x: left, y: box.y + box.h - 8, w: right - left, h: 4 });
}

/**
 * The overview for worlds that have none of their own: a strip along the top
 * of the frame with a cell for every subagent. `plate` draws the backing of a
 * cell, for worlds that only want another look. Cells are lower in a square or
 * upright frame with three subagents or more.
 */
export function crewStrip(g: Brush, scene: Scene, crew: Crew, plate?: (box: Box, member: CrewMember) => void): void {
  const { frame, theme } = scene;
  const count = crew.members.length;
  const columns = columnsOf(frame, count);
  const rows = Math.ceil(count / columns);
  const slim = isSlim(frame, count);
  const high = rows * cellOf(frame, count) + (rows - 1) * 12;
  const [{ x, w }, { y }] = [safeArea(frame), safeArea(frame, 28)];
  const cells = crewCells({ x, y: y - (1 - crew.presence) * (high + 12 + y), w, h: high }, count, columns);
  const size = slim ? 20 : 22;
  const names = crewNames(crew.members.map(({ name }) => name), Math.floor(((cells[0] as Box).w - size * 2.6) / (size * 0.6)) - (slim ? COUNT + 1 : 0));
  for (const [index, member] of crew.members.entries()) {
    const box = cells[index] as Box;
    g.save();
    g.globalAlpha *= clamp(member.presence);
    if (plate) plate(box, member);
    else {
      g.fillStyle = fade(theme.colors.panel, 0.92);
      rounded(g, box, 10);
      g.fill();
      g.fillStyle = member.color;
      rounded(g, { ...box, w: 7 }, 3);
      g.fill();
    }
    (slim ? crewLine : crewEntry)(g, scene, crew, member, names[index] as string, box, size);
    g.restore();
  }
}
