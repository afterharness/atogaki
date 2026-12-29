import { gunzipSync, gzipSync } from "node:zlib";

/** Size of a tar header, and what the contents of files are filled up to. */
const BLOCK = 512;

/** Largest contents of a pack. Fonts and recordings take the most, and a few megabytes hold plenty of those. */
const LIMIT = 50 * 1024 * 1024;

/**
 * Whether a path in an archive is one that a pack can have: plain names with
 * slashes in between, that cannot lead out of its folder on any system.
 */
function isPlain(path: string): boolean {
  return path.length <= 100 && path.split("/").every((part) => /^[\w@+. -]+$/.test(part) && !/^\.+$/.test(part) && !/^ | $|\.$/.test(part));
}

/**
 * Puts files into a `.tgz` that any tar can open. The same files always give
 * the same tar, so nothing about the computer or the time gets in.
 * @param files contents by path, with slashes.
 * @throws when a path is not one that `unpack` takes.
 */
export function pack(files: Map<string, Buffer>): Buffer {
  const blocks: Buffer[] = [];
  for (const [path, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!isPlain(path)) throw new Error(`"${path}" cannot be the name of a file in a pack; use letters, digits, and at most 100 characters`);
    const header = Buffer.alloc(BLOCK);
    const octal = (value: number, at: number, length: number) => header.write(value.toString(8).padStart(length - 1, "0"), at, "latin1");
    header.write(path, 0, "utf8");
    octal(0o644, 100, 8);
    octal(0, 108, 8);
    octal(0, 116, 8);
    octal(data.length, 124, 12);
    octal(0, 136, 12);
    header.write("0", 156, "latin1");
    header.write("ustar\0" + "00", 257, "latin1");
    header.write(`${sumOf(header).toString(8).padStart(6, "0")}\0 `, 148, "latin1");
    blocks.push(header, data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(2 * BLOCK)]), { level: 9 });
}

/** A header's checksum, which counts its own field as spaces. */
const sumOf = (header: Buffer): number => header.reduce((sum, byte, at) => sum + (at >= 148 && at < 156 ? 32 : byte), 0);

/**
 * Takes the files out of an archive that may come from anyone. It reads only
 * what `pack` writes, ordinary files with plain names, and refuses everything
 * else that tar knows, such as links and absolute paths, since those are ways
 * to write outside a pack's folder.
 * @throws when the archive is damaged, too large, or has anything else in it.
 */
export function unpack(archive: Buffer): Map<string, Buffer> {
  let tar: Buffer;
  try {
    tar = gunzipSync(archive, { maxOutputLength: LIMIT });
  } catch (error) {
    throw new Error((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? "the archive is too large for a pack" : "this is not the archive of a pack");
  }
  const files = new Map<string, Buffer>();
  const known = new Set<string>();
  for (let at = 0; ; ) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.length < BLOCK) throw new Error("the archive of the pack is cut off");
    if (header.every((byte) => byte === 0)) return files;
    const field = (start: number, length: number) => header.toString("utf8", start, start + length).replace(/\0.*$/s, "");
    const path = field(0, 100);
    const size = Number.parseInt(field(124, 12), 8);
    if (Number.parseInt(field(148, 8), 8) !== sumOf(header) || !(size >= 0)) throw new Error("the archive of the pack is damaged");
    if (field(156, 1) !== "0" || field(345, 155) !== "" || !isPlain(path)) throw new Error(`the archive has something in it that a pack cannot have: "${path}"`);
    // Some systems take names that differ only in case for the same file.
    if (known.has(path.toLowerCase())) throw new Error(`the archive has "${path}" in it twice`);
    known.add(path.toLowerCase());
    const data = tar.subarray(at + BLOCK, at + BLOCK + size);
    if (data.length < size) throw new Error("the archive of the pack is cut off");
    files.set(path, data);
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
}
