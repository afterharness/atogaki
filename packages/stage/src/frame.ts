import type { Size } from "@ekonte/schema";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where things go in one output shape.
 *
 * Scenes always draw on the same 764 × 552 canvas, `art`, and the stage
 * places and scales it. A scene therefore works in every size without knowing
 * which one it is in.
 */
export interface Frame {
  size: Size;
  width: number;
  height: number;
  /** The scene canvas. Text inside it is always clear of app buttons. */
  art: Box & { scale: number };
  /** The panel drawn around the canvas; may reach into unsafe margins. */
  panel: Box;
  caption: Box;
  /** Offset from one beat's cell to the next. */
  step: { x: number; y: number };
}

/** Size of the canvas scenes draw on. */
export const ART = { w: 764, h: 552 } as const;

/**
 * The vertical frame keeps text between y 288 and 1248 and right of x 120,
 * left of 888, narrowing to 780 below y 840: the area TikTok, Reels, and
 * Shorts all leave uncovered.
 */
export const FRAMES: Record<Size, Frame> = {
  "9:16": {
    size: "9:16",
    width: 1080,
    height: 1920,
    art: { x: 122, y: 290, ...ART, scale: 1 },
    panel: { x: 72, y: 242, w: 936, h: 640 },
    caption: { x: 120, y: 922, w: 650, h: 320 },
    step: { x: 0, y: 1130 },
  },
  "1:1": {
    size: "1:1",
    width: 1080,
    height: 1080,
    art: { x: 122, y: 104, ...ART, scale: 1 },
    panel: { x: 72, y: 60, w: 936, h: 640 },
    caption: { x: 120, y: 738, w: 850, h: 270 },
    step: { x: 0, y: 1080 },
  },
  "16:9": {
    size: "16:9",
    width: 1920,
    height: 1080,
    art: { x: 130, y: 196, ...ART, scale: 1.25 },
    panel: { x: 76, y: 140, w: 1070, h: 800 },
    caption: { x: 1210, y: 320, w: 600, h: 440 },
    step: { x: 1920, y: 0 },
  },
};
