/** Colors of the surroundings at one moment. */
export interface Scenery {
  /** Top of the background. */
  sky: string;
  /** Bottom of the background. */
  horizon: string;
  /** What the files stand on. */
  ground: string;
  /** Lines and marks on the ground, and quiet text. */
  line: string;
}

/**
 * A look: colors and type, as plain data. Themes never contain code, so any
 * theme can be combined with any pack. All colors are `#rrggbb`.
 *
 * The scenery moves from `start` to `finish` over the whole film, so the
 * scene itself shows how far along the work is.
 */
export interface Theme {
  id: string;
  start: Scenery;
  finish: Scenery;
  colors: {
    /** Backing of tags, code, and commands. */
    panel: string;
    onPanel: string;
    mutedOnPanel: string;
    /** The agent, and light coming from it. */
    agent: string;
    /** Reading and searching. */
    look: string;
    good: string;
    bad: string;
    /** Files, one color per folder. */
    files: string[];
  };
  fonts: {
    /** The opening prompt. */
    display: string;
    /** Everything else: names, code, and commands. */
    code: string;
  };
  /** Font files, as npm paths resolved from the package that ships the theme. */
  files: { family: string; weight: number; file: string }[];
}

const TYPE = {
  fonts: { display: "JetBrains Mono", code: "JetBrains Mono" },
  files: [500, 800].map((weight) => ({
    family: "JetBrains Mono",
    weight,
    file: `@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${weight}-normal.woff2`,
  })),
};

/** The default: work starts before sunrise and ends in daylight. */
export const dawn: Theme = {
  id: "dawn",
  start: { sky: "#11152b", horizon: "#2b2a55", ground: "#232748", line: "#5a62a0" },
  finish: { sky: "#8fc3d6", horizon: "#f7dcb4", ground: "#e8dcc3", line: "#7d7466" },
  colors: {
    panel: "#12162a",
    onPanel: "#f4f1e8",
    mutedOnPanel: "#9aa3c7",
    agent: "#ffb52e",
    look: "#59d0f0",
    good: "#5fe39b",
    bad: "#ff6b57",
    files: ["#f3efe4", "#e07a53", "#3f8f8b", "#e9b949", "#7d8fc9", "#c65b6e", "#92b36a", "#b98bc4"],
  },
  ...TYPE,
};

/** The same city, but the sun never comes up. */
export const night: Theme = {
  id: "night",
  start: { sky: "#070910", horizon: "#12162b", ground: "#12152a", line: "#434b7a" },
  finish: { sky: "#0c1030", horizon: "#3a2a5c", ground: "#1d2145", line: "#6a74b4" },
  colors: { ...dawn.colors, files: ["#8d95c9", "#b5688f", "#4d8fae", "#a48ad8", "#5f74c4", "#c47a7a", "#5da08a", "#c4a565"] },
  ...TYPE,
};

/** Themes that work with every pack. */
export const THEMES: Record<string, Theme> = { dawn, night };
