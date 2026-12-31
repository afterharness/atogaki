import { Text } from "ink";
import type { ReactNode } from "react";
import { colors, logo } from "./theme.js";

/** The name, with the A in its frame as in the logo. */
export const Brand = ({ children }: { children?: ReactNode }) => (
  <Text wrap="truncate-end">
    <Text bold {...logo}>{" A "}</Text>
    <Text bold> Atogaki</Text>
    {children ? <Text color={colors.soft}>{"  "}{children}</Text> : null}
  </Text>
);

export const Good = () => <Text color={colors.green}>✓</Text>;
export const Bad = () => <Text color={colors.amber}>✗</Text>;

/** Facts next to each other, such as a length and a mode. */
export const Facts = ({ children }: { children: ReactNode[] }) => (
  <Text color={colors.soft}>
    {children.filter(Boolean).map((fact, index) => (
      <Text key={index}>
        {index > 0 ? <Text color={colors.line}> · </Text> : null}
        {fact}
      </Text>
    ))}
  </Text>
);

/** Keys that do something now, and what they do. */
export const Keys = ({ keys }: { keys: [key: string, does: string][] }) => (
  <Text color={colors.soft} wrap="truncate-end">
    {keys.map(([key, does], index) => (
      <Text key={key}>
        {index > 0 ? "   " : ""}
        <Text color={colors.blue}>{key}</Text> {does}
      </Text>
    ))}
  </Text>
);
