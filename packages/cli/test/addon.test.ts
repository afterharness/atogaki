import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { main } from "../src/index.js";
import { addonState, installAddon, loadSdk, removeAddon, type Installer } from "../src/mcp/addon.js";

const saved = { ...process.env };
let home: string;

/** Leaves what npm would, without a network. */
const installer: Installer = async (dir) => mkdirSync(join(dir, "node_modules"));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "atogaki-"));
  process.env.ATOGAKI_HOME = home;
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(home, { recursive: true, force: true });
});

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

it("does not come with Atogaki", async () => {
  expect(Object.keys(json("../package.json").dependencies).filter((name) => name.startsWith("@modelcontextprotocol"))).toEqual([]);
  let error = "";
  const write = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((error += String(chunk)), true));
  expect(await main(["mcp"])).toBe(1);
  write.mockRestore();
  expect(error).toContain("atogaki mcp install");
});

it("is made of the versions that are tested here", () => {
  const { packages: addon } = json("../addon/package-lock.json");
  const { packages: ours } = json("../../../package-lock.json");
  const names = Object.keys(addon).filter(Boolean);
  expect(names).toContain("node_modules/@modelcontextprotocol/server");
  for (const name of names) expect({ name, integrity: addon[name].integrity }).toEqual({ name, integrity: ours[name].integrity });
});

it("is installed, replaced, and removed as a whole", async () => {
  expect(await addonState()).toBe("missing");
  const dir = await installAddon(installer);
  expect(await addonState()).toBe("ready");
  writeFileSync(join(dir, "package-lock.json"), "{}");
  expect(await addonState()).toBe("outdated");
  await expect(loadSdk()).rejects.toThrow("another version");
  await installAddon(installer);
  expect(await addonState()).toBe("ready");
  expect(await removeAddon()).toBe(true);
  expect(await removeAddon()).toBe(false);
  expect(existsSync(dir)).toBe(false);
});

it("stays as it was when a new one cannot be had", async () => {
  await installAddon(installer);
  await expect(installAddon(async () => Promise.reject(new Error("no network")))).rejects.toThrow("no network");
  expect(await addonState()).toBe("ready");
  expect(readdirSync(home)).toEqual(["mcp"]);
});
