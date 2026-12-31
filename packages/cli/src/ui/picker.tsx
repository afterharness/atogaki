import { basename } from "node:path";
import type { SessionRef } from "@atogaki/adapters";
import { harnessName } from "@atogaki/schema";
import { Box, Text, useInput, useWindowSize } from "ink";
import { Brand, Keys } from "./parts.js";
import { having, SearchLine, useSearch } from "./search.js";
import { colors, oneLine } from "./theme.js";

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

const textOf = (ref: SessionRef) => `${titleOf(ref)} ${harnessName(ref.harness)} ${ref.harness} ${folderOf(ref)} ${ref.id}`;

/** The sessions that have every word of the filter in their title, agent, folder, or id. */
export const matching = (sessions: SessionRef[], filter: string): SessionRef[] => having(sessions, filter, textOf);

/** Lines around the list: the title, the filter, the keys, and the space between them. */
const AROUND = 7;

interface Props {
  sessions: SessionRef[];
  /** Gets the session, "packs" to look at the packs first, or null when the person leaves without one. */
  onDone: (ref: SessionRef | "packs" | null) => void;
}

/**
 * A list of sessions to move through with the arrow keys, and to narrow down
 * by typing. As every letter goes to the filter, the way to the packs is Tab.
 */
export function Picker({ sessions, onDone }: Props) {
  const { columns, rows } = useWindowSize();
  const height = Math.max(3, Math.min(12, rows - AROUND));
  const { filter, found, chosen, shown, reset, press } = useSearch(sessions, textOf, height);

  useInput((input, key) => {
    if (key.ctrl && input === "c") onDone(null);
    else if (key.escape) filter ? reset() : onDone(null);
    else if (key.return) chosen && onDone(chosen);
    else if (key.tab) onDone("packs");
    else press(input, key);
  });

  return (
    <Box flexDirection="column">
      <Brand>Which session should it be?</Brand>
      <Box marginY={1} flexDirection="column">
        <SearchLine filter={filter}>{filter ? `${found.length} of ${sessions.length}` : `${sessions.length} sessions`}</SearchLine>
      </Box>
      <Box flexDirection="column" height={Math.min(height, sessions.length)}>
        {found.length === 0 ? <Text color={colors.soft}>No session matches that.</Text> : null}
        {shown.map(({ item: ref, isChosen }) => {
          const tone = isChosen ? colors.blue : colors.soft;
          return (
            <Box key={`${ref.harness} ${ref.path} ${ref.id}`} gap={2}>
              <Box flexGrow={1} flexBasis={0}>
                <Text wrap="truncate-end" bold={isChosen} color={isChosen ? colors.blue : undefined}>{isChosen ? "›" : " "} {titleOf(ref)}</Text>
              </Box>
              {columns >= 80 ? <Box width={18} flexShrink={0}><Text wrap="truncate-end" color={tone}>{folderOf(ref)}</Text></Box> : null}
              {columns >= 56 ? <Box width={11} flexShrink={0}><Text wrap="truncate-end" color={tone}>{harnessName(ref.harness)}</Text></Box> : null}
              <Box width={12} flexShrink={0} justifyContent="flex-end"><Text wrap="truncate-end" color={tone}>{ago(ref.updated)}</Text></Box>
            </Box>
          );
        })}
      </Box>
      <Box marginTop={1}><Keys keys={[["↑↓", "move"], ["enter", "choose"], ["tab", "packs"], ["esc", filter ? "clear" : "quit"]]} /></Box>
    </Box>
  );
}
