import type { ImportResult } from "@atogaki/library";
import type { LocalPack } from "@atogaki/packs";
import type { PackCheck } from "@atogaki/render";
import type { PackListing } from "@atogaki/schema";
import { Box, Text } from "ink";
import type { FoundPack } from "../output.js";
import { Bad, Brand, Facts, Good } from "./parts.js";
import { colors, oneLine, visible } from "./theme.js";

const widest = (names: string[]) => Math.max(0, ...names.map((name) => name.length));

/** The published packs that a search found. */
export const Published = ({ packs }: { packs: FoundPack[] }) => (
  <Box flexDirection="column" marginY={1} rowGap={1}>
    {packs.map(({ pack, have }) => (
      <Box key={pack.name} columnGap={2}>
        <Box width={widest(packs.map((item) => item.pack.name))} flexShrink={0}><Text bold color={colors.blue}>{pack.name}</Text></Box>
        <Box flexDirection="column">
          <Text>{oneLine(pack.description)}</Text>
          <Facts>{[pack.version, `by ${oneLine(pack.author)}`, oneLine(pack.license), have ? <Text color={colors.green}>{have}</Text> : null]}</Facts>
        </Box>
      </Box>
    ))}
  </Box>
);

/** The packs on this computer. Folders are for copying, so this is drawn without wrapping. */
export function Packs({ packs }: { packs: LocalPack[] }) {
  const name = widest(["core", ...packs.map((pack) => pack.name)]);
  const version = widest(packs.map((pack) => pack.version));
  return (
    <Box flexDirection="column">
      <Text><Text bold color={colors.blue}>{"core".padEnd(name)}</Text><Text color={colors.soft}>  part of Atogaki</Text></Text>
      {packs.map((pack) => (
        <Text key={pack.name}>
          <Text bold color={colors.blue}>{pack.name.padEnd(name)}</Text>
          {`  ${pack.version.padEnd(version)}  `}
          <Text color={pack.from === "installed" ? colors.green : colors.soft}>{pack.from}</Text>
          {"  "}
          <Text color={colors.soft}>{visible(pack.dir)}</Text>
        </Text>
      ))}
    </Box>
  );
}

/** The published packs that are not on this computer. Only their names are for copying, so descriptions are cut to fit. */
export function Available({ packs }: { packs: PackListing[] }) {
  const name = widest(packs.map((pack) => pack.name));
  return (
    <Box flexDirection="column" marginY={1}>
      <Text bold>Available to install</Text>
      {packs.map((pack) => (
        <Text key={pack.name} wrap="truncate-end">
          <Text bold color={colors.blue}>{pack.name.padEnd(name)}</Text>
          {`  ${pack.version}  `}
          <Text color={colors.soft}>{oneLine(pack.description)}</Text>
        </Text>
      ))}
    </Box>
  );
}

/** Animations by the action they play, with ids that can be passed to --animations. */
export const Animations = ({ packs }: { packs: { pack: string; animations: Record<string, string[]> }[] }) => (
  <Box flexDirection="column">
    {packs.map(({ pack, animations }) => (
      <Box key={pack} flexDirection="column" marginTop={1}>
        <Text bold>{oneLine(pack)}</Text>
        {Object.entries(animations).map(([action, names]) => (
          <Box key={action} columnGap={2}>
            <Box width={8} flexShrink={0}><Text color={colors.soft}>{oneLine(action)}</Text></Box>
            <Box columnGap={2} flexWrap="wrap">
              {names.map((name) => <Text key={name} color={colors.blue}>{oneLine(`${pack}/${name}`)}</Text>)}
            </Box>
          </Box>
        ))}
      </Box>
    ))}
  </Box>
);

/** What the library took in, and what it did not. */
export const Added = ({ result: { added, skipped } }: { result: ImportResult }) => (
  <Box flexDirection="column">
    {added.map((reel) => <Text key={reel.file}><Good /> {oneLine(reel.title)}<Text color={colors.soft}>  {oneLine(reel.pack ?? "unknown pack")}</Text></Text>)}
    {skipped.map(({ file, reason }, index) => <Text key={index}><Text color={colors.amber}>! skipped</Text> {visible(file)}<Text color={colors.soft}>  {oneLine(reason)}</Text></Text>)}
  </Box>
);

/** One check of a pack, with the problems it found. */
export function Check({ check: { name, findings } }: { check: PackCheck }) {
  const failed = findings.some(({ severity }) => severity === "error");
  return (
    <Box flexDirection="column">
      <Text>{findings.length === 0 ? <Good /> : failed ? <Bad /> : <Text color={colors.amber}>!</Text>} {oneLine(name)}</Text>
      {findings.map(({ severity, code, time, message }, index) => (
        <Box key={index} paddingLeft={4}>
          <Text>
            <Text color={colors.amber} bold={severity === "error"}>{severity}</Text> {oneLine(code)}
            <Text color={colors.soft}>{time === undefined ? "" : ` at ${time} s`}</Text>: {visible(message)}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

/** Where the descriptions in the help text start. */
const ASIDE = 32;

/** The help text with its commands and headings set apart. The first line is the name and what Atogaki does. */
export const Help = ({ text }: { text: string }) => (
  <Box flexDirection="column">
    {text.trimEnd().split("\n").map((line, index) => {
      if (index === 0) return <Brand key={index}>{line.replace(/^atogaki: /, "")}</Brand>;
      if (!line.startsWith(" ")) return <Text key={index} bold>{line || " "}</Text>;
      return <Text key={index}><Text color={colors.blue}>{line.slice(0, ASIDE)}</Text>{line.slice(ASIDE)}</Text>;
    })}
  </Box>
);
