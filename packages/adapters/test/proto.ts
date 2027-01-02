function varint(value: number): Buffer {
  const bytes: number[] = [];
  for (let rest = value; ; rest = Math.floor(rest / 128)) {
    if (rest < 128) return Buffer.from([...bytes, rest]);
    bytes.push((rest % 128) + 128);
  }
}

/** Writes a protobuf message from its fields, which are numbers, text, or other messages. */
export const proto = (...fields: [number, number | string | Buffer][]): Buffer =>
  Buffer.concat(
    fields.flatMap(([number, value]) => {
      if (typeof value === "number") return [varint(number * 8), varint(value)];
      const data = Buffer.from(value);
      return [varint(number * 8 + 2), varint(data.length), data];
    }),
  );
