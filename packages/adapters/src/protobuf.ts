/** One field of a protobuf message. Numbers and bytes are told apart by what is there. */
export interface Field {
  number: number;
  value?: number;
  bytes?: Uint8Array;
}

/** Reads a number in the format that protobuf packs them in; null at the end of the data. */
function varint(data: Uint8Array, start: number): { value: number; next: number } | null {
  let value = 0;
  for (let at = start, scale = 1; at < data.length; at++, scale *= 128) {
    const byte = data[at] as number;
    value += (byte & 127) * scale;
    if (byte < 128) return { value, next: at + 1 };
  }
  return null;
}

/** The fields of a message, in order; none when the data is not one. */
export function parseFields(data: Uint8Array | undefined): Field[] {
  const fields: Field[] = [];
  if (!data) return fields;
  for (let at = 0; at < data.length; ) {
    const key = varint(data, at);
    if (!key) return [];
    const wire = key.value % 8;
    const number = Math.floor(key.value / 8);
    at = key.next;
    if (wire === 1 || wire === 5) {
      at += wire === 1 ? 8 : 4;
      continue;
    }
    const amount = wire === 0 || wire === 2 ? varint(data, at) : null;
    if (!amount) return [];
    at = amount.next;
    if (wire === 0) {
      fields.push({ number, value: amount.value });
      continue;
    }
    if (at + amount.value > data.length) return [];
    fields.push({ number, bytes: data.subarray(at, at + amount.value) });
    at += amount.value;
  }
  return fields;
}

export const bytesOf = (fields: Field[], number: number): Uint8Array | undefined => fields.find((field) => field.number === number && field.bytes)?.bytes;

export const textOf = (fields: Field[], number: number): string => Buffer.from(bytesOf(fields, number) ?? []).toString("utf8");

export const messageOf = (fields: Field[], number: number): Field[] => parseFields(bytesOf(fields, number));

/** Every message that a repeated field holds. */
export const messagesOf = (fields: Field[], number: number): Field[][] => fields.flatMap((field) => (field.number === number && field.bytes ? [parseFields(field.bytes)] : []));

/** Every number that a repeated field holds, which are packed into one value as a rule. */
export function numbersOf(fields: Field[], number: number): number[] {
  return fields.flatMap(({ number: own, value, bytes }) => {
    if (own !== number) return [];
    const list = value === undefined ? [] : [value];
    for (let at = 0; bytes && at < bytes.length; ) {
      const next = varint(bytes, at);
      if (!next) break;
      list.push(next.value);
      at = next.next;
    }
    return list;
  });
}

/** A number that is not zero, which is the same as a missing one in protobuf. */
export const numberOf = (fields: Field[], number: number): number | undefined => fields.find((field) => field.number === number && field.value)?.value;

/** Ids of other messages, which are the 32 bytes of their hash, as hexadecimal. */
export const idsOf = (fields: Field[], number: number): string[] =>
  fields.flatMap(({ number: own, bytes }) => (own === number && bytes?.length === 32 ? [Buffer.from(bytes).toString("hex")] : []));
