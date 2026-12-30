/**
 * The colors of atogaki.dev, from `src/styles/tokens.css` there. There is no
 * red on the site, so what failed is amber, and always has a mark or a word
 * that says so: nothing may be told by color alone.
 *
 * Body text has no color here, as it keeps the one of the terminal.
 */
const DARK = {
  /** What is chosen, what can be typed, and edits. */
  blue: "#a4dded",
  /** The spotlight, warnings, and failures. */
  amber: "#ffc24b",
  /** What worked. */
  green: "#7fdca4",
  /** Text that matters less. */
  soft: "#abb4b9",
  /** Lines, and the empty part of a bar. */
  line: "#69747b",
};

/** The same hues, dark enough to be read on white. The site itself is only ever dark. */
const LIGHT: typeof DARK = { blue: "#1d6b82", amber: "#9a5b00", green: "#1b7444", soft: "#5a656b", line: "#8d979c" };

/** Whether a terminal says that its background is light. Many say nothing, and count as dark. */
export const isLight = (setting = process.env.COLORFGBG): boolean => ["7", "15"].includes(setting?.split(";").at(-1) ?? "");

/** No color at all with NO_COLOR, which Ink does not know about. Weight and marks remain. */
export const colors: Partial<typeof DARK> = process.env.NO_COLOR ? {} : isLight() ? LIGHT : DARK;

/** The two colors of the logo: a white frame with dark ink. */
export const logo = process.env.NO_COLOR ? {} : { backgroundColor: "#f4f6f7", color: "#1a1c1e" };

/**
 * Makes everything in a text visible. Ink passes on the colors that a text
 * brings along, and with those a session or a pack could hide some of what
 * the person is about to approve. So could characters that turn the direction
 * of writing around.
 */
export const visible = (text: string): string =>
  text
    .replaceAll("\r\n", "\n")
    .replaceAll("\t", "  ")
    .replace(/[\u202a-\u202e\u2066-\u2069]|(?!\n)\p{Cc}/gu, (char) => {
      const code = char.codePointAt(0) as number;
      if (code < 0x20) return String.fromCodePoint(0x2400 + code);
      return `<U+${code.toString(16).toUpperCase().padStart(4, "0")}>`;
    });

/** The same for a text that has to stay on one line. */
export const oneLine = (text: string): string => visible(text.replace(/\s+/g, " ").trim());
