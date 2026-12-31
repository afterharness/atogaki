import { compareVersions, type LocalPack } from "@atogaki/packs";
import type { PackListing } from "@atogaki/schema";
import { Box, Text, useInput, useWindowSize } from "ink";
import { useEffect, useState } from "react";
import type { PackSource } from "../output.js";
import { Brand, Facts, Keys } from "./parts.js";
import { SearchLine, useSearch } from "./search.js";
import { colors, oneLine, visible } from "./theme.js";

/** A pack on this computer, a published one, or both. */
interface Entry {
  name: string;
  local?: LocalPack | undefined;
  listing?: PackListing | undefined;
}

const descriptionOf = ({ local, listing }: Entry) => oneLine(listing?.description ?? local?.description ?? "");
const textOf = (entry: Entry) => `${entry.name} ${descriptionOf(entry)} ${entry.listing?.author ?? ""} ${standing(entry)}`;

/** What enter does with a pack, if anything. */
function offer({ local, listing }: Entry): "install" | "update" | undefined {
  if (!listing) return undefined;
  if (!local) return "install";
  return compareVersions(listing.version, local.version) > 0 ? "update" : undefined;
}

const standing = (entry: Entry) => (offer(entry) === "update" ? "update" : entry.local?.from ?? "available");

/** Adds the published packs. Those that are only published go last, so that nothing that is already on screen moves. */
const withPublished = (entries: Entry[], packs: PackListing[]): Entry[] => [
  ...entries.map((entry) => ({ ...entry, listing: packs.find(({ name }) => name === entry.name) })),
  ...packs.filter(({ name }) => !entries.some((entry) => entry.name === name)).map((listing) => ({ name: listing.name, listing })),
];

/** The facts about a pack that help to decide on it. */
function factsOf({ local, listing }: Entry): string[] {
  if (!listing) return local ? [local.version] : [];
  const count = Object.values(listing.animations).flat().length;
  return [
    local && local.version !== listing.version ? `${local.version}, and ${listing.version} is published` : listing.version,
    `by ${oneLine(listing.author)}`,
    oneLine(listing.license),
    ...(count > 0 ? [`${count} animation${count === 1 ? "" : "s"}`] : []),
    ...(listing.theme ? ["colors"] : []),
    ...(listing.sounds ? ["sounds"] : []),
  ];
}

/** Lines around the list: the title, the filter, the facts, the message, the keys, and the space between them. */
const AROUND = 11;

/** Lines for the whole description of the chosen pack, which only a window of some height has room for. */
const ABOUT = 2;

interface Props {
  local: LocalPack[];
  source: PackSource;
  /** Gets true when the person stops Atogaki, and false when they only leave the list. */
  onDone: (stop: boolean) => void;
}

/**
 * All packs, those on this computer and those that are published, to look
 * through and to install. The first are there at once. The others come when the
 * network has them, and if it does not, that is only a message.
 */
export function Packs({ local, source, onDone }: Props) {
  const { rows } = useWindowSize();
  const [entries, setEntries] = useState<Entry[]>(() => local.map((pack) => ({ name: pack.name, local: pack })));
  const [isLoading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ good: boolean; text: string } | null>(null);
  const about = rows >= AROUND + ABOUT + 6 ? ABOUT : 0;
  const height = Math.max(3, Math.min(12, rows - AROUND - about - 1));
  const { filter, found, chosen, shown, reset, press } = useSearch(entries, textOf, height);
  const action = chosen && !busy ? offer(chosen) : undefined;

  useEffect(() => {
    source.published()
      .then((packs) => setEntries((now) => withPublished(now, packs)))
      .catch((error: Error) => setMessage({ good: false, text: `Only the packs on this computer are shown: ${error.message}` }))
      .finally(() => setLoading(false));
  }, [source]);

  const get = async (listing: PackListing) => {
    setBusy(listing.name);
    setMessage(null);
    try {
      const pack = await source.install(listing);
      setEntries((now) => now.map((entry) => (entry.name === pack.name ? { ...entry, local: pack } : entry)));
      setMessage({ good: true, text: `Installed ${pack.name} ${pack.version}` });
    } catch (error) {
      setMessage({ good: false, text: (error as Error).message });
    } finally {
      setBusy(null);
    }
  };

  useInput((input, key) => {
    if (key.ctrl && input === "c") return onDone(true);
    // Leaving now would leave open whether the pack was installed.
    if (busy) return;
    if (key.escape) filter ? reset() : onDone(false);
    else if (key.return) action && chosen?.listing && void get(chosen.listing);
    else press(input, key);
  });

  const width = Math.min(26, Math.max(0, ...entries.map(({ name }) => name.length)) + 2);
  return (
    <Box flexDirection="column">
      <Brand>Packs</Brand>
      <Box marginY={1} flexDirection="column">
        <SearchLine filter={filter}>{isLoading ? "looking for more…" : filter ? `${found.length} of ${entries.length}` : `${entries.length} packs`}</SearchLine>
      </Box>
      <Box flexDirection="column" height={Math.max(1, Math.min(height, entries.length))}>
        {found.length === 0 ? <Text color={colors.soft}>{filter ? "No pack matches that." : isLoading ? "" : "There are no packs."}</Text> : null}
        {shown.map(({ item, isChosen }) => (
          <Box key={item.name} gap={2}>
            <Box width={width} flexShrink={0}><Text wrap="truncate-end" bold={isChosen} color={isChosen ? colors.blue : undefined}>{isChosen ? "›" : " "} {item.name}</Text></Box>
            <Box flexGrow={1} flexBasis={0}><Text wrap="truncate-end" color={colors.soft}>{descriptionOf(item)}</Text></Box>
            <Box width={9} flexShrink={0}><Text color={item.local ? (offer(item) ? colors.amber : colors.green) : colors.blue}>{standing(item)}</Text></Box>
          </Box>
        ))}
      </Box>
      {about > 0 ? <Box marginTop={1} height={about} overflow="hidden"><Text>{chosen ? descriptionOf(chosen) : ""}</Text></Box> : null}
      <Box marginTop={about > 0 ? 0 : 1} height={1} overflow="hidden"><Text wrap="truncate-end"><Facts>{chosen ? factsOf(chosen) : []}</Facts></Text></Box>
      <Box marginTop={1} height={2} overflow="hidden">
        {busy ? <Text color={colors.soft}>Installing {busy}…</Text> : message ? <Text><Text color={message.good ? colors.green : colors.amber}>{message.good ? "✓" : "!"}</Text> {visible(message.text)}</Text> : null}
      </Box>
      <Box marginTop={1}><Keys keys={[["↑↓", "move"], ...(action ? [["enter", action] as [string, string]] : []), ["esc", filter ? "clear" : "close"]]} /></Box>
    </Box>
  );
}
