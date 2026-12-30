import { Box, Text, useInput } from "ink";
import { Keys } from "./parts.js";
import { colors } from "./theme.js";

/** Gets true for yes, false for no, and null when the person stops Atogaki. */
type Answer = (answer: boolean | null) => void;

/**
 * Asks for approval of the text above it. Only the letter y gives it. Enter is
 * a no, since it is the key that people press without reading.
 */
export function Confirm({ canHide, onDone }: { canHide: boolean; onDone: Answer }) {
  useInput((input, key) => {
    if (key.ctrl && input === "c") onDone(null);
    else if (key.ctrl || key.meta) return;
    else if (input === "y" || input === "Y") onDone(true);
    else if (input === "n" || input === "N" || key.return || key.escape) onDone(false);
  });
  return (
    <Box flexDirection="column">
      <Text><Text color={colors.amber}>?</Text> <Text bold>Is all of this fine to publish?</Text></Text>
      {canHide ? <Text color={colors.soft}>  To hide all code, names, and text instead, answer no and run this again with <Text color={colors.blue}>--abstract</Text>.</Text> : null}
      <Box marginTop={1}><Keys keys={[["y", "yes, approve it"], ["n or enter", "no"]]} /></Box>
    </Box>
  );
}
