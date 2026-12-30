import { duration, onScreenText, schedule, type Step, type Storyboard } from "@atogaki/schema";
import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { detail } from "../library.js";
import { Bad, Facts, Good } from "./parts.js";
import { colors, oneLine, visible } from "./theme.js";

/** The color of a step: edits and results stand out, and looking around does not. */
function toneOf(step: Step): string | undefined {
  switch (step.action) {
    case "edit":
      return colors.blue;
    case "run":
      return step.data.ok ? colors.green : colors.amber;
    case "read":
    case "search":
    case "web":
      return colors.soft;
    default:
      return undefined;
  }
}

const Lines = ({ added, removed }: { added: number; removed: number }) => (
  <Text>
    <Text color={colors.green}>+{added}</Text> <Text color={colors.amber}>−{removed}</Text>
  </Text>
);

function Detail({ step }: { step: Step }): ReactNode {
  switch (step.action) {
    case "edit":
      return <>{oneLine(step.data.path)}  <Lines {...step.data} /></>;
    case "end":
      return <>{step.data.files} files  <Lines {...step.data} /></>;
    case "run":
      return <>{step.data.ok ? <Good /> : <Bad />} {step.data.ok ? null : <Text color={colors.amber}>failed </Text>}{oneLine(step.data.command)}</>;
    default:
      return oneLine(detail(step));
  }
}

/**
 * The film at a glance: a piece for every step, as long as its share of the
 * time. Left out when there is no room for a piece of each.
 */
function Strip({ board, width }: { board: Storyboard; width: number }) {
  const total = board.steps.reduce((sum, step) => sum + step.seconds, 0);
  const cells = Math.min(width, 72);
  if (board.steps.length * 2 > cells) return null;
  let [time, from] = [0, 0];
  return (
    <Box marginTop={1}>
      <Text wrap="truncate-end">
        {board.steps.map((step, index) => {
          time += step.seconds;
          // Whatever the steps before it took by being rounded up is taken off the later ones.
          const left = (board.steps.length - 1 - index) * 2;
          const to = Math.min(cells - left, Math.max(from + 2, Math.round((time / total) * cells)));
          const length = to - from - 1;
          from = to;
          return <Text key={step.id} color={step.spotlight ? colors.amber : toneOf(step)}>{(step.spotlight ? "★" : "━").padEnd(length, "━")} </Text>;
        })}
      </Text>
    </Box>
  );
}

/** The steps of a storyboard, one to a line. */
export function StoryboardView({ board, width }: { board: Storyboard; width: number }) {
  const slots = schedule(board);
  return (
    <Box flexDirection="column" marginY={1}>
      <Text bold>{oneLine(board.title)}</Text>
      <Facts>{[board.tier, `score ${board.score}`, `${duration(board)} s`, board.mode === "abstract" ? <Text color={colors.amber}>abstract</Text> : board.mode]}</Facts>
      <Strip board={board} width={width} />
      <Box flexDirection="column" marginTop={1}>
        {board.steps.map((step, index) => (
          <Box key={step.id}>
            <Box width={6} flexShrink={0} justifyContent="flex-end"><Text color={colors.soft}>{(slots[index]?.start ?? 0).toFixed(1)}</Text></Box>
            <Box width={4} flexShrink={0} justifyContent="center"><Text color={colors.line}>{step.agent === "main" ? " " : "↳"}</Text></Box>
            <Box width={8} flexShrink={0}><Text color={toneOf(step)} bold={step.action === "prompt"}>{step.action}</Text></Box>
            <Box width={2} flexShrink={0}><Text color={colors.amber}>{step.spotlight ? "★" : " "}</Text></Box>
            <Text wrap="truncate-end"><Detail step={step} /></Text>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/**
 * All that a video will show, under the step it belongs to. Every string is
 * there in full, and wrapped rather than cut, as this is what the person
 * approves.
 */
export function TextView({ board }: { board: Storyboard }) {
  const groups: { step: string; texts: string[] }[] = [];
  for (const { step, text } of onScreenText(board)) {
    const last = groups.at(-1);
    if (last?.step === step) last.texts.push(text);
    else groups.push({ step, texts: [text] });
  }
  return (
    <Box flexDirection="column" marginY={1}>
      <Text bold>Everything “{oneLine(board.title)}” will show</Text>
      {groups.map(({ step, texts }, index) => (
        <Box key={index} flexDirection="column" marginTop={1}>
          <Text color={colors.blue}>{visible(step)}</Text>
          <Box flexDirection="column" borderStyle="single" borderTop={false} borderRight={false} borderBottom={false} borderColor={colors.line} paddingLeft={1}>
            {texts.map((text, row) => <Text key={row}>{visible(text)}</Text>)}
          </Box>
        </Box>
      ))}
    </Box>
  );
}
