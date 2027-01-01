import type { SessionRef } from "@atogaki/adapters";
import { harnessName } from "@atogaki/schema";
import { render, renderToString, Text } from "ink";
import type { ReactNode } from "react";
import { Cancelled, type Output } from "../output.js";
import { summary, type Answers } from "../setup.js";
import { Confirm } from "./confirm.js";
import { Added, Animations, Available, Check, Help, Packs, Published } from "./lists.js";
import { Bad, Facts, Good } from "./parts.js";
import { Packs as Browser } from "./packs.js";
import { ago, Picker } from "./picker.js";
import { clock, Progress } from "./progress.js";
import { Setup } from "./setup.js";
import { ChangesView, HistoryView, StoryboardView, TextView } from "./storyboard.js";
import { colors, oneLine, visible } from "./theme.js";

/** Wider than any line, so that Ink leaves wrapping to the terminal, which copies wrapped lines as one. */
const UNWRAPPED = 10_000;

const width = () => process.stdout.columns || 80;

/** Prints something that stays as it is, for the terminal to scroll away. */
function print(node: ReactNode, columns = width(), stream: NodeJS.WriteStream = process.stdout): void {
  stream.write(`${renderToString(node, { columns })}\n`);
}

/**
 * Shows a question until it is answered, and then takes it off the screen, so
 * that only what came of it is left in the scrollback.
 */
async function ask<T>(question: (answer: (value: T) => void) => ReactNode): Promise<T> {
  let answer: { value: T } | undefined;
  const screen = render(
    question((value) => {
      if (answer) return;
      answer = { value };
      screen.rerender(null);
      screen.unmount();
    }),
    { exitOnCtrlC: false, interactive: true },
  );
  await screen.waitUntilExit();
  if (!answer) throw new Cancelled();
  return answer.value;
}

/** Output for people: the colors of atogaki.dev, and screens that answer to keys. */
export const styled: Output = {
  line: (text = "") => void process.stdout.write(`${text}\n`),
  done: (text) => print(<Text><Good /> {visible(text)}</Text>, UNWRAPPED),
  note: (text) => print(<Text><Text color={colors.amber}>!</Text> {visible(text)}</Text>, UNWRAPPED),
  next: (purpose, command) => print(<Text>{purpose}: <Text color={colors.blue}>{visible(command)}</Text></Text>, UNWRAPPED),
  error(message) {
    // Errors can go to a file while the rest goes to the terminal.
    if (process.stderr.isTTY) print(<Text><Bad /> <Text bold color={colors.amber}>Error</Text>  {visible(message)}</Text>, UNWRAPPED, process.stderr);
    else process.stderr.write(`atogaki: ${message}\n`);
  },
  help: (text) => print(<Help text={text} />, UNWRAPPED),
  storyboard: (board) => print(<StoryboardView board={board} width={width()} />),
  text: (board) => print(<TextView board={board} />),
  history: (entries) => print(<HistoryView entries={entries} />),
  changes: (changes) => print(<ChangesView changes={changes} />),
  added: (result) => print(<Added result={result} />, UNWRAPPED),
  published: (packs) => print(<Published packs={packs} />),
  packs: (packs) => print(<Packs packs={packs} />, UNWRAPPED),
  available: (packs) => print(<Available packs={packs} />),
  animations: (packs) => print(<Animations packs={packs} />),
  check: (check) => print(<Check check={check} />),
  checked(errors, warnings) {
    const text = `${errors} errors, ${warnings} warnings`;
    if (errors > 0) print(<Text><Bad /> <Text bold color={colors.amber}>{text}</Text></Text>);
    else print(<Text><Good /> <Text bold>{text}</Text></Text>);
  },
  rendered({ file, seconds, took }) {
    print(<Text><Good /> <Text bold>Rendered</Text><Text color={colors.soft}>  {seconds} s of video in {clock(took)}</Text></Text>);
    styled.line(file);
  },

  // Nothing in it moves, as reading a session leaves the screen no time to.
  async wait(text, work) {
    const screen = render(<Text color={colors.soft}>{text}</Text>, { interactive: true, patchConsole: false });
    try {
      return await work();
    } finally {
      screen.rerender(null);
      screen.unmount();
      await screen.waitUntilExit();
    }
  },

  async progress(work) {
    let shown = 0;
    const screen = render(<Progress percent={shown} />, { interactive: true });
    try {
      return await work((percent) => {
        if (percent <= shown) return;
        shown = percent;
        screen.rerender(<Progress percent={shown} />);
      });
    } finally {
      screen.rerender(null);
      screen.unmount();
      await screen.waitUntilExit();
    }
  },

  async choose(sessions) {
    const ref = await ask<SessionRef | "packs" | null>((answer) => <Picker sessions={sessions} onDone={answer} />);
    if (!ref) throw new Cancelled();
    if (ref === "packs") return ref;
    print(<Text wrap="truncate-end"><Good /> {oneLine(ref.title ?? ref.id)}<Text color={colors.soft}>  {harnessName(ref.harness)}, {ago(ref.updated)}</Text></Text>);
    return ref;
  },

  async browse(local, source) {
    if (await ask<boolean>((done) => <Browser local={local} source={source} onDone={done} />)) throw new Cancelled();
  },

  async setup(session, choices, start) {
    const answers = await ask<Answers | "back" | null>((done) => <Setup session={session.title ?? session.id} choices={choices} start={start} onDone={done} />);
    if (answers === null) throw new Cancelled();
    if (answers === "back") return null;
    print(<Text wrap="truncate-end"><Good /> <Facts>{summary(answers, choices).map(oneLine)}</Facts></Text>);
    return answers;
  },

  async confirm({ canHide }) {
    const answer = await ask<boolean | null>((done) => <Confirm canHide={canHide} onDone={done} />);
    if (answer === null) throw new Cancelled();
    if (answer) styled.done("Approved.");
    else styled.note("Not approved.");
    return answer;
  },
};
