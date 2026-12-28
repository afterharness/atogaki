export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

/** Fast at first, then settling. Input and output run from 0 to 1. */
export const easeOut = (value: number) => 1 - (1 - clamp(value)) ** 3;

/** Slow, fast, slow. */
export const easeInOut = (value: number) => {
  const k = clamp(value);
  return k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2;
};

/** Overshoots a little before it settles. */
export const easeBack = (value: number) => {
  const k = clamp(value) - 1;
  return 1 + 2.7 * k ** 3 + 1.7 * k ** 2;
};

/** Progress of a part: 0 before `from`, 1 after `to`. */
export const part = (p: number, from: number, to: number) => clamp((p - from) / (to - from));

/** Up and down again: 0, 1 in the middle, 0. */
export const pulse = (p: number) => Math.sin(clamp(p) * Math.PI);
