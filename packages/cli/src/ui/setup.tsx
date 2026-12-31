import { Box, Text, useInput, useWindowSize } from "ink";
import { useMemo, useState } from "react";
import { destinationHelp, outline, rowsOf, type Answers, type Choices, type Option, type Row } from "../setup.js";
import { Brand, Keys } from "./parts.js";
import { SearchLine, useSearch, windowOf } from "./search.js";
import { colors, oneLine, visible } from "./theme.js";

/** Lines around the rows: the title, the session, the help, the keys, and the space between them. */
const AROUND = 10;

/** Width of the names of the rows, with the mark in front. */
const LABEL = 15;

/** The last row. It is no question, so it is not among the others. */
const DONE = "done";

interface Props {
  /** The session that was chosen. */
  session: string;
  choices: Choices;
  /** The first answers, which options and the saved style decide. */
  start: Answers;
  /** Gets the answers, "back" to choose another session, or null when the person stops Atogaki. */
  onDone: (answers: Answers | "back" | null) => void;
}

/** What is searched in a list of options. */
const textOf = ({ label, help }: Option) => `${label} ${help}`;

/** The options while there is no list of them, always the same so that nothing is searched again. */
const NONE: Option[] = [];

/** What a row says while another one is chosen. */
function valueOf(row: Row): string {
  if (row.kind === "choice") return row.options[row.at]?.label ?? "";
  return row.kind === "text" ? row.text || row.empty : row.summary;
}

/** The chosen row's answer: all options next to each other if they fit, and else the one of now. */
function Active({ row, room }: { row: Row; room: number }) {
  if (row.kind === "text") {
    return (
      <Text wrap="truncate-start">
        {visible(row.text)}<Text color={colors.blue}>▏</Text>
        {row.text ? null : <Text color={colors.soft}>{oneLine(row.empty)}</Text>}
      </Text>
    );
  }
  if (row.kind === "list" || row.many) return <Text wrap="truncate-end" color={colors.blue}>{oneLine(valueOf(row))}<Text color={colors.soft}>  space to choose</Text></Text>;
  const labels = row.options.map(({ label }) => oneLine(label));
  if (labels.reduce((sum, label) => sum + label.length + 4, 0) <= room) {
    return (
      <Text>
        {labels.map((label, index) => (
          <Text key={index} bold={index === row.at} color={index === row.at ? colors.blue : colors.soft}>{index === row.at ? "●" : "○"} {label}  </Text>
        ))}
      </Text>
    );
  }
  const count = `  ${row.at + 1} of ${labels.length}`;
  return (
    <Box>
      <Text bold wrap="truncate-end" color={colors.blue}>‹ {labels[row.at]} ›</Text>
      <Box flexShrink={0}><Text color={colors.soft}>{count}</Text></Box>
    </Box>
  );
}

/** What the chosen row is about, on two lines at most, so that nothing below it moves. */
const Help = ({ text }: { text: string }) => (
  <Box marginTop={1} height={2} overflow="hidden"><Text color={colors.soft}>{visible(text)}</Text></Box>
);

/** Things to turn on and off, in place of the form for as long as it takes. */
function Checklist({ row, at, height }: { row: Row & { kind: "list" }; at: number; height: number }) {
  const first = windowOf(at, row.items.length, height);
  const width = Math.max(...row.items.map(({ id }) => oneLine(id).length)) + 6;
  return (
    <Box flexDirection="column">
      {row.items.slice(first, first + height).map(({ id, note, on }, index) => {
        const chosen = first + index === at;
        return (
          <Box key={id} gap={2}>
            <Box width={width}><Text wrap="truncate-end" bold={chosen} color={chosen ? colors.blue : on ? undefined : colors.soft}>{chosen ? "›" : " "} {on ? "[✓]" : "[ ]"} {oneLine(id)}</Text></Box>
            <Box flexShrink={0}><Text color={colors.soft}>{note}</Text></Box>
          </Box>
        );
      })}
    </Box>
  );
}

/** Options to choose one of, with what each is about, in place of the form for as long as it takes. */
function Options({ all, shown, height }: { all: Option[]; shown: { item: Option; isChosen: boolean }[]; height: number }) {
  const width = Math.min(26, Math.max(...all.map(({ label }) => oneLine(label).length)) + 2);
  return (
    <Box flexDirection="column" height={Math.min(height, all.length)}>
      {shown.length === 0 ? <Text color={colors.soft}>Nothing matches that.</Text> : null}
      {shown.map(({ item: { label, help }, isChosen }, index) => (
        <Box key={index} gap={2}>
          <Box width={width} flexShrink={0}><Text wrap="truncate-end" bold={isChosen} color={isChosen ? colors.blue : undefined}>{isChosen ? "›" : " "} {oneLine(label)}</Text></Box>
          <Text wrap="truncate-end" color={colors.soft}>{oneLine(help)}</Text>
        </Box>
      ))}
    </Box>
  );
}

/**
 * Every question about a video on one screen. All have an answer from the
 * start, so a person can go through them with Enter, change only what they
 * care about, or go straight to the end.
 */
export function Setup({ session, choices, start, onDone }: Props) {
  const { columns, rows: lines } = useWindowSize();
  const [answers, setAnswers] = useState(start);
  // Rows come and go with the answers, so the chosen one is known by its id.
  const [id, setId] = useState("abstract");
  const [open, setOpen] = useState<number | null>(null);
  const rows = useMemo(() => rowsOf(answers, choices), [answers, choices]);
  const ids = [...rows.map((row) => row.id), DONE];
  const at = Math.max(0, ids.indexOf(id));
  const row = rows[at];
  const list = open !== null && row?.kind === "list" ? row : undefined;
  const many = open !== null && row?.kind === "choice" && row.many ? row : undefined;
  const inList = list ? Math.min(open ?? 0, list.items.length - 1) : 0;

  const roomy = lines > rows.length + 1 + 3 + AROUND;
  const height = Math.max(3, Math.min(rows.length + 1, lines - AROUND));
  const first = windowOf(at, ids.length, height);
  const search = useSearch(many?.options ?? NONE, textOf, height);

  /** Answers the chosen question, from what the answers are by now, since fast typing can be ahead of the screen. */
  const answer = (to: (current: Row) => Partial<Answers> | undefined) =>
    setAnswers((now) => {
      const current = rowsOf(now, choices).find((item) => item.id === id);
      return current ? { ...now, ...to(current) } : now;
    });
  const edit = (to: (text: string) => string) => answer((current) => (current.kind === "text" ? current.change(to(current.text)) : undefined));
  const turn = (by: number) =>
    answer((current) => (current.kind === "choice" ? current.options[(current.at + by + current.options.length) % current.options.length]?.change : undefined));
  const flip = (item: number) => answer((current) => (current.kind === "list" ? current.items[item]?.change : undefined));
  const move = (by: number) => setId(ids[(at + by + ids.length) % ids.length] as string);

  useInput((input, key) => {
    if (key.ctrl && input === "c") return onDone(null);
    if (many) {
      const { chosen } = search;
      if (key.escape && search.filter) search.reset();
      else if (key.escape) setOpen(null);
      else if (key.return && chosen) {
        answer(() => chosen.change);
        setOpen(null);
      } else search.press(input, key);
      return;
    }
    if (list) {
      const go = (to: number) => setOpen(Math.max(0, Math.min(list.items.length - 1, to)));
      if (key.escape || key.return || key.leftArrow) setOpen(null);
      else if (key.upArrow) go(inList - 1);
      else if (key.downArrow) go(inList + 1);
      else if (key.pageUp) go(inList - height);
      else if (key.pageDown) go(inList + height);
      else if (key.home) go(0);
      else if (key.end) go(list.items.length);
      else if (input === " ") flip(inList);
      return;
    }
    if (key.upArrow || (key.tab && key.shift)) return move(-1);
    if (key.downArrow) return move(1);
    if (key.tab || key.end) return setId(DONE);
    if (key.home) return setId(ids[0] as string);
    if (key.return) return row ? move(1) : onDone(answers);
    if (row?.kind === "text") {
      if (key.escape && row.text) edit(() => "");
      else if (key.escape) onDone("back");
      else if (key.backspace || key.delete) edit((text) => [...text].slice(0, -1).join(""));
      else if (key.ctrl && input === "u") edit(() => "");
      else if (!key.ctrl && !key.meta && input) edit((text) => text + input.replace(/\p{Cc}+/gu, " "));
      return;
    }
    if (key.escape) return onDone("back");
    if (row?.kind === "choice" && row.many) {
      if (!key.rightArrow && input !== " ") return;
      search.reset(row.at);
      setOpen(row.at);
    } else if (row?.kind === "choice" && (key.leftArrow || key.rightArrow || input === " ")) turn(key.leftArrow ? -1 : 1);
    else if (row?.kind === "list" && row.items.length > 0 && (key.rightArrow || input === " ")) setOpen(0);
  });

  const doing = (): [string, string][] => {
    if (many) return [["↑↓", "move"], ["enter", "choose"], ["esc", search.filter ? "clear" : "back"]];
    if (list) return [["↑↓", "move"], ["space", "on or off"], ["enter", "done"]];
    const leave: [string, string] = ["esc", row?.kind === "text" && row.text ? "clear" : "back"];
    if (!row) return [["enter", "continue"], ["↑↓", "move"], leave];
    const act: Record<Row["kind"], [string, string]> = { choice: ["←→", "change"], text: ["type", "to change"], list: ["space", "choose"] };
    return [["↑↓", "move"], row.kind === "choice" && row.many ? act.list : act[row.kind], ["enter", "next"], ["tab", "finish"], leave];
  };

  const title = (list ?? many)?.label ?? "What should the video be like?";
  const help = many ? search.chosen?.help ?? "" : row ? (row.kind === "choice" ? row.options[row.at]?.help ?? "" : row.help) : `Next, you see its steps and approve its text. ${destinationHelp(answers, outline(answers, choices).title)}`;
  return (
    <Box flexDirection="column">
      <Box>
        <Box flexGrow={1} flexBasis={0}><Brand>{title}</Brand></Box>
        <Box flexShrink={0} marginLeft={2}><Text color={colors.soft}>{many ? "" : list ? `${inList + 1} of ${list.items.length}` : roomy ? "" : `${at + 1} of ${ids.length}`}</Text></Box>
      </Box>
      <Box marginTop={1} flexDirection="column">
        {many ? <SearchLine filter={search.filter}>{`${search.filter ? `${search.found.length} of ` : ""}${many.options.length}`}</SearchLine> : <Text wrap="truncate-end" color={colors.soft}>  {oneLine(session)}</Text>}
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {many ? <Options all={many.options} shown={search.shown} height={height} /> : null}
        {list ? <Checklist row={list} at={inList} height={height} /> : null}
        {list || many ? null : ids.slice(first, first + height).map((name, index) => {
          const item = rows[first + index];
          const chosen = name === ids[at];
          const gap = roomy && first + index > 0 && item?.group !== rows[first + index - 1]?.group ? 1 : 0;
          const tone = chosen ? colors.blue : undefined;
          return (
            <Box key={name} marginTop={gap}>
              {item ? (
                <>
                  <Box width={LABEL} flexShrink={0}><Text bold={chosen} color={tone}>{chosen ? "›" : " "} {item.label}</Text></Box>
                  {chosen ? <Active row={item} room={columns - LABEL} /> : <Text wrap="truncate-end" color={colors.soft}>{oneLine(valueOf(item))}</Text>}
                </>
              ) : <Text bold color={tone}>{chosen ? "›" : " "} Continue</Text>}
            </Box>
          );
        })}
      </Box>
      <Help text={help} />
      <Box marginTop={1}><Keys keys={doing()} /></Box>
    </Box>
  );
}
