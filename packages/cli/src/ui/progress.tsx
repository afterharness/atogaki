import { Box, Text, useAnimation, useWindowSize } from "ink";
import { colors } from "./theme.js";

const SPINNER = [..."⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"];

/** Minutes and seconds, as on a player. */
export const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/**
 * How far a render is, and for how long it has been going. It listens to no
 * keys, so that Ctrl+C still reaches the renderer, which is another process.
 */
export function Progress({ percent }: { percent: number }) {
  const { frame, time } = useAnimation({ interval: 100 });
  const { columns } = useWindowSize();
  const width = Math.max(8, Math.min(40, columns - 32));
  const full = Math.round((Math.max(0, Math.min(100, percent)) / 100) * width);
  return (
    <Box>
      <Text wrap="truncate-end">
        <Text color={colors.blue}>{SPINNER[frame % SPINNER.length]}</Text> Rendering{"  "}
        <Text color={colors.blue}>{"━".repeat(full)}</Text>
        <Text color={colors.line}>{"─".repeat(width - full)}</Text>
        {`${Math.floor(percent)}%`.padStart(6)}
        <Text color={colors.soft}>{"  "}{clock(time)}</Text>
      </Text>
    </Box>
  );
}
