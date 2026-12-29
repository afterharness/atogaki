import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/index.js";
import { update, type UpdateOptions } from "../src/update.js";

const RELEASES = "https://github.com/afterharness/atogaki/releases";

let home: string;
let installed: string;
let said: string[];
let asked: string[];
const saved = { ...process.env };

/** Makes a throwaway home folder, with a place in it where the installer would have put the program. */
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "atogaki-update-")));
  installed = join(home, ".local/share/atogaki/app/packages/cli/dist");
  mkdirSync(installed, { recursive: true });
  process.env.HOME = home;
  delete process.env.ATOGAKI_FORCE;
  said = [];
  asked = [];
});

afterEach(() => {
  process.env = { ...saved };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
});

/** An installer that only notes how it was called. */
const NOTES = 'echo "$1 force=${ATOGAKI_FORCE:-no}" >"$HOME/ran"\n';

/** Answers as GitHub does when `version` is the latest release, and `installer` its install.sh. */
function publish(version: string, installer = NOTES): void {
  vi.stubGlobal("fetch", async (address: string, options?: RequestInit) => {
    asked.push(address);
    if (address === `${RELEASES}/latest`) {
      expect(options?.redirect).toBe("manual");
      return new Response(null, { status: 302, headers: { location: `${RELEASES}/tag/v${version}` } });
    }
    if (address === `${RELEASES}/download/v${version}/install.sh`) return new Response(installer);
    return new Response(null, { status: 404 });
  });
}

const run = (options: Partial<UpdateOptions> = {}) => update({ version: "0.4.0", dir: installed, ...options }, (text = "") => void said.push(text));
const ran = () => (existsSync(join(home, "ran")) ? readFileSync(join(home, "ran"), "utf8").trim() : null);

describe("update", () => {
  it("runs the installer of a newer release, for that release", async () => {
    publish("0.10.0");
    await run();
    expect(ran()).toBe("v0.10.0 force=no");
  });

  it("does nothing when this version is the latest, or newer", async () => {
    publish("0.4.0");
    await run();
    publish("0.3.0");
    await run();
    expect(said).toEqual(["Atogaki 0.4.0 is the latest version.", "Atogaki 0.4.0 is newer than the latest release, 0.3.0."]);
    expect(ran()).toBeNull();
  });

  it("fails when the installer does", async () => {
    publish("0.5.0", "exit 3\n");
    await expect(run()).rejects.toThrow("the update was not finished");
  });

  it("fails when the release has no installer", async () => {
    publish("0.5.0");
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (address: string, options?: RequestInit) => (address.endsWith("install.sh") ? new Response(null, { status: 404 }) : answer(address, options)));
    await expect(run()).rejects.toThrow("the answer was 404");
    expect(ran()).toBeNull();
  });

  it("says so when GitHub cannot be reached", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND github.com") });
    });
    await expect(run()).rejects.toThrow("could not reach github.com: getaddrinfo ENOTFOUND github.com");
    await expect(run({ check: true })).rejects.toThrow("could not reach github.com");
  });

  it("takes nothing but a version from the answer", async () => {
    for (const location of [undefined, `${RELEASES}`, `${RELEASES}/tag/nightly`, `${RELEASES}/tag/v1.0.0;reboot`]) {
      vi.stubGlobal("fetch", async () => new Response(null, { status: 302, headers: location ? { location } : {} }));
      await expect(run()).rejects.toThrow("could not find the latest version");
    }
    expect(ran()).toBeNull();
  });
});

describe("update --check", () => {
  it("tells of a newer version, and installs nothing", async () => {
    publish("0.5.0");
    await run({ check: true });
    expect(said[0]).toContain("Atogaki 0.5.0 is out, and you have 0.4.0.");
    expect(said[1]).toBe("Get it with: atogaki update");
    expect(asked).toEqual([`${RELEASES}/latest`]);
    expect(ran()).toBeNull();
  });

  it("installs nothing with --force either", async () => {
    publish("0.5.0");
    await run({ check: true, force: true });
    expect(ran()).toBeNull();
  });

  it("works in a checkout, and says how to update that", async () => {
    publish("0.5.0");
    await run({ check: true, dir: import.meta.dirname });
    expect(said[1]).toContain("just install");
  });
});

describe("update in a checkout", () => {
  it("refuses before it asks the network for anything", async () => {
    publish("0.5.0");
    await expect(run({ dir: import.meta.dirname })).rejects.toThrow(/just install.*--force/);
    expect(asked).toEqual([]);
    expect(ran()).toBeNull();
  });

  it("installs the latest release with --force, even when it is no newer", async () => {
    publish("0.4.0");
    await run({ dir: import.meta.dirname, force: true });
    expect(ran()).toBe("v0.4.0 force=1");
  });
});

it("is a command, and takes no version", async () => {
  publish("99.0.0");
  const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  expect(await main(["update", "--check"])).toBe(0);
  expect(String(out.mock.calls[0]?.[0])).toContain("Atogaki 99.0.0 is out");
  expect(await main(["update"])).toBe(1);
  expect(await main(["update", "v0.2.0"])).toBe(1);
  expect(String(err.mock.calls[1]?.[0])).toContain("always gets the latest version");
  expect(ran()).toBeNull();
});
