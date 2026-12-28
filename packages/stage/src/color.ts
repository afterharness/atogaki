type Rgb = [number, number, number];

const cache = new Map<string, Rgb>();

function parse(color: string): Rgb {
  const known = cache.get(color);
  if (known) return known;
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  const rgb = hex
    ? ([0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb)
    : ((/^rgb\((\d+),(\d+),(\d+)\)$/.exec(color)?.slice(1).map(Number) as Rgb | undefined) ?? null);
  if (!rgb) throw new Error(`"${color}" is not a #rrggbb color`);
  if (cache.size < 5000) cache.set(color, rgb);
  return rgb;
}

/** Blends two `#rrggbb` or `rgb()` colors; `amount` 0 gives the first, 1 the second. */
export function mix(a: string, b: string, amount: number): string {
  const [x, y] = [parse(a), parse(b)];
  const k = Math.min(1, Math.max(0, amount));
  return `rgb(${x.map((value, at) => Math.round(value + ((y[at] as number) - value) * k)).join(",")})`;
}

/** A color with transparency. */
export function fade(color: string, alpha: number): string {
  return `rgba(${parse(color).join(",")},${Math.min(1, Math.max(0, alpha)).toFixed(3)})`;
}

/** Contrast ratio between two colors, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const light = (color: string) => {
    const [r, g, b] = parse(color).map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    }) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
