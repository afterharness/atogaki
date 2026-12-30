import { basename } from "node:path";
import type { SessionRef } from "@atogaki/adapters";
import { harnessName } from "@atogaki/schema";
import { Box, Text, useInput, useWindowSize } from "ink";
import { useMemo, useState } from "react";
import { Brand, Keys } from "./parts.js";
import { colors, oneLine, visible } from "./theme.js";

/** How long ago something was, in as few characters as will do. */
export function ago(then: number, now = Date.now()): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.floor(minutes / 60 / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(then).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const titleOf = (ref: SessionRef) => oneLine(ref.title ?? "") || ref.id;
const folderOf = (ref: SessionRef) => oneLine(basename(ref.cwd ?? ""));

/** The sessions that have every word of the filter in their title, agent, folder, or id. */
export function matching(sessions: SessionRef[], filter: string): SessionRef[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return sessions;
  return sessions.filter((ref) => {
    const text = `${titleOf(ref)} ${harnessName(ref.harness)} ${ref.harness} ${folderOf(ref)} ${ref.id}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Lines around the list: the title, the filter, the keys, and the space between them. */
const AROUND = 7;

interface Props {
  sessions: SessionRef[];
  /** Gets the session, or null when the person leaves without one. */
  onDone: (ref: SessionRef | null) => void;
}

/** A list of sessions to move through with the arrow keys, and to narrow down by typing. */
export function Picker({ sessions, onDone }: Props) {
  const { columns, rows } = useWindowSize();
  const [{ filter, at }, setState] = useState({ filter: "", at: 0 });
  const found = useMemo(() => matching(sessions, filter), [sessions, filter]);
  const height = Math.max(3, Math.min(12, rows - AROUND));
  const first = Math.max(0, Math.min(at - Math.floor(height / 2), found.length - height));

  useInput((input, key) => {
    const move = (by: number) => setState((now) => ({ ...now, at: Math.max(0, Math.min(found.length - 1, now.at + by)) }));
    const search = (change: (filter: string) => string) => setState((now) => ({ filter: change(now.filter), at: 0 }));
    if (key.ctrl && input === "c") onDone(null);
    else if (key.escape) filter ? search(() => "") : onDone(null);
    else if (key.return) found[at] && onDone(found[at]);
    else if (key.upArrow || (key.ctrl && input === "p")) move(-1);
    else if (key.downArrow || (key.ctrl && input === "n")) move(1);
    else if (key.pageUp) move(-height);
    else if (key.pageDown) move(height);
    else if (key.home) move(-found.length);
    else if (key.end) move(found.length);
    else if (key.backspace || key.delete) search((text) => [...text].slice(0, -1).join(""));
    else if (key.ctrl && input === "u") search(() => "");
    else if (!key.ctrl && !key.meta && !key.tab && input) search((text) => text + input.replace(/\p{Cc}+/gu, " "));
  });

  return (
    <Box flexDirection="column">
      <Brand>Which session should it be?</Brand>
      <Box marginY={1}>
        <Text wrap="truncate-start">
          <Text color={colors.blue}>/ </Text>
          {filter ? visible(filter) : <Text color={colors.soft}>type to filter</Text>}
          {filter ? <Text color={colors.blue}>▏</Text> : null}
        </Text>
        <Box flexGrow={1} />
        <Box flexShrink={0} marginLeft={2}>
          <Text color={colors.soft}>{filter ? `${found.length} of ${sessions.length}` : `${sessions.length} sessions`}</Text>
        </Box>
      </Box>
      <Box flexDirection="column" height={Math.min(height, sessions.length)}>
        {found.length === 0 ? <Text color={colors.soft}>No session matches that.</Text> : null}
        {found.slice(first, first + height).map((ref, index) => {
          const chosen = first + index === at;
          const tone = chosen ? colors.blue : colors.soft;
          return (
            <Box key={`${ref.harness} ${ref.path} ${ref.id}`} gap={2}>
              <Box flexGrow={1} flexBasis={0}>
                <Text wrap="truncate-end" bold={chosen} color={chosen ? colors.blue : undefined}>{chosen ? "›" : " "} {titleOf(ref)}</Text>
              </Box>
              {columns >= 80 ? <Box width={18} flexShrink={0}><Text wrap="truncate-end" color={tone}>{folderOf(ref)}</Text></Box> : null}
              {columns >= 56 ? <Box width={11} flexShrink={0}><Text wrap="truncate-end" color={tone}>{harnessName(ref.harness)}</Text></Box> : null}
              <Box width={12} flexShrink={0} justifyContent="flex-end"><Text wrap="truncate-end" color={tone}>{ago(ref.updated)}</Text></Box>
            </Box>
          );
        })}
      </Box>
      <Box marginTop={1}><Keys keys={[["↑↓", "move"], ["enter", "choose"], ["esc", filter ? "clear" : "quit"]]} /></Box>
    </Box>
  );
}
