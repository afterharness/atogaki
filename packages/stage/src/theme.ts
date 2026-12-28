/**
 * A look: colors and type, as plain data. Themes never contain code, so any
 * theme can be combined with any pack.
 */
export interface Theme {
  id: string;
  colors: {
    /** Background of the whole frame. */
    paper: string;
    /** Main text and lines on `paper`. */
    ink: string;
    /** Background of light picture panels. */
    light: string;
    /** Background of dark picture panels, and text on them. */
    dark: string;
    onDark: string;
    /** Quiet text, readable on `light` and `paper`, and on `dark`. */
    muted: string;
    mutedOnDark: string;
    /** Sketch lines, highlights, and emphasis. */
    accent: string;
    accentOnDark: string;
    bad: string;
    badOnDark: string;
    good: string;
    goodOnDark: string;
  };
  fonts: {
    display: string;
    body: string;
    code: string;
  };
  /** Font files, as npm paths resolved from the package that ships the theme. */
  files: { family: string; weight: number; file: string }[];
}

const FILES = {
  archivoBlack: { family: "Archivo Black", weight: 400, file: "@fontsource/archivo-black/files/archivo-black-latin-400-normal.woff2" },
  archivo: { family: "Archivo", weight: 600, file: "@fontsource/archivo/files/archivo-latin-600-normal.woff2" },
  mono: { family: "JetBrains Mono", weight: 500, file: "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2" },
  monoBold: { family: "JetBrains Mono", weight: 800, file: "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-800-normal.woff2" },
} as const;

const TYPE = {
  fonts: { display: "Archivo Black", body: "Archivo", code: "JetBrains Mono" },
  files: Object.values(FILES),
};

/** The default: an animator's storyboard sheet, in ink with blue pencil. */
export const sheet: Theme = {
  id: "sheet",
  colors: {
    paper: "#dfe4e1",
    ink: "#14171c",
    light: "#f8faf6",
    dark: "#14171c",
    onDark: "#f3f5f1",
    muted: "#56606b",
    mutedOnDark: "#9aa5b1",
    accent: "#2a55d4",
    accentOnDark: "#8fb0ff",
    bad: "#c8240f",
    badOnDark: "#ff8573",
    good: "#0a6b3b",
    goodOnDark: "#6fe0a0",
  },
  ...TYPE,
};

/** The same sheet under a lamp at night. */
export const night: Theme = {
  id: "night",
  colors: {
    paper: "#191c2b",
    ink: "#eef0fa",
    light: "#262b40",
    dark: "#0d0f19",
    onDark: "#eef0fa",
    muted: "#a7aecb",
    mutedOnDark: "#a7aecb",
    accent: "#ffc65c",
    accentOnDark: "#ffc65c",
    bad: "#ff8b7a",
    badOnDark: "#ff8b7a",
    good: "#74e3ae",
    goodOnDark: "#74e3ae",
  },
  ...TYPE,
};

/** Themes that ship with the core and work with every pack. */
export const THEMES: Record<string, Theme> = { sheet, night };

/** Turns a theme into CSS custom properties, `--paper` to `--font-code`. */
export function themeCss(theme: Theme): string {
  const name = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const colors = Object.entries(theme.colors).map(([key, value]) => `--${name(key)}:${value};`);
  const fonts = Object.entries(theme.fonts).map(([key, value]) => `--font-${key}:"${value}";`);
  return `:root{${[...colors, ...fonts].join("")}}`;
}
