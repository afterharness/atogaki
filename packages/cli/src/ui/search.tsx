import { Box, Text, type Key } from "ink";
import { useMemo, useState, type ReactNode } from "react";
import { colors, visible } from "./theme.js";

/** The part of a list that fits, with the chosen line in the middle where possible. */
export const windowOf = (at: number, count: number, height: number) => Math.max(0, Math.min(at - Math.floor(height / 2), count - height));

/** The items that have every word of the filter in their text. */
export function having<T>(items: T[], filter: string, textOf: (item: T) => string): T[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((item) => {
    const text = textOf(item).toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * A list to move through with the arrow keys, and to narrow down by typing.
 * It has no screen or keys of its own: whoever shows it passes on the keys
 * that mean nothing else there, so that every such list answers to the same ones.
 * @param textOf what is searched. It has to stay the same function, or the search is done again every time.
 * @param height how many lines there are for the list.
 */
export function useSearch<T>(items: T[], textOf: (item: T) => string, height: number) {
  const [{ filter, at }, setState] = useState({ filter: "", at: 0 });
  const found = useMemo(() => having(items, filter, textOf), [items, filter, textOf]);
  const move = (by: number) => setState((now) => ({ ...now, at: Math.max(0, Math.min(found.length - 1, now.at + by)) }));
  const search = (change: (filter: string) => string) => setState((now) => ({ filter: change(now.filter), at: 0 }));
  const first = windowOf(at, found.length, height);
  return {
    filter,
    found,
    chosen: found[at],
    /** The items that fit, and whether each is the chosen one. */
    shown: found.slice(first, first + height).map((item, index) => ({ item, isChosen: first + index === at })),
    /** Starts over without a filter, at one of the items. */
    reset: (to = 0) => setState({ filter: "", at: to }),
    press(input: string, key: Key): void {
      if (key.upArrow || (key.ctrl && input === "p")) move(-1);
      else if (key.downArrow || (key.ctrl && input === "n")) move(1);
      else if (key.pageUp) move(-height);
      else if (key.pageDown) move(height);
      else if (key.home) move(-found.length);
      else if (key.end) move(found.length);
      else if (key.backspace || key.delete) search((text) => [...text].slice(0, -1).join(""));
      else if (key.ctrl && input === "u") search(() => "");
      else if (!key.ctrl && !key.meta && !key.tab && !key.return && !key.escape && input) search((text) => text + input.replace(/\p{Cc}+/gu, " "));
    },
  };
}

/** What was typed to narrow a list down, and next to it, how much is left. */
export const SearchLine = ({ filter, children }: { filter: string; children: ReactNode }) => (
  <Box>
    <Text wrap="truncate-start">
      <Text color={colors.blue}>/ </Text>
      {filter ? visible(filter) : <Text color={colors.soft}>type to filter</Text>}
      {filter ? <Text color={colors.blue}>▏</Text> : null}
    </Text>
    <Box flexGrow={1} />
    <Box flexShrink={0} marginLeft={2}><Text color={colors.soft}>{children}</Text></Box>
  </Box>
);
