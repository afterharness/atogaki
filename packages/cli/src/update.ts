import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { compareVersions, load, reach } from "@atogaki/packs";

type Say = (text?: string) => void;

const RELEASES = "https://github.com/afterharness/atogaki/releases";
const CHANGELOG = "https://atogaki.dev/changelog/";

export interface UpdateOptions {
  /** The version that is running. */
  version: string;
  /** Only tell whether there is a newer version. */
  check?: boolean | undefined;
  /** Install the latest release whatever is there now. */
  force?: boolean | undefined;
  /** The folder of the code that is running, which tells how it was installed. */
  dir?: string;
}

/**
 * The version of the latest release. It is read from where GitHub's page for
 * the latest release leads, as GitHub's API only answers a few questions an
 * hour from one address, which people in an office share.
 * @throws when GitHub cannot be reached, or leads anywhere but to a version.
 */
export async function latestVersion(): Promise<string> {
  const response = await reach(`${RELEASES}/latest`, { redirect: "manual" });
  const version = /\/releases\/tag\/v(\d+\.\d+\.\d+)$/.exec(response.headers.get("location") ?? "")?.[1];
  if (!version) throw new Error(`could not find the latest version at ${RELEASES} (the answer was ${response.status})`);
  return version;
}

/** Whether the code in a folder was put there by `install.sh`, which goes by HOME, and not built in a checkout. */
async function isFromInstaller(dir: string): Promise<boolean> {
  const root = await realpath(join(process.env.HOME ?? "", ".local/share/atogaki")).catch(() => null);
  return root !== null && (await realpath(dir)).startsWith(root + sep);
}

/**
 * Runs the installer that belongs to a release, for that release. It is passed
 * on stdin, as when it is piped from curl. Ctrl+C reaches the installer too,
 * so this process waits for it to clean up instead of ending first.
 * @throws when it fails. It has said why by then.
 */
async function runInstaller(version: string, force: boolean): Promise<void> {
  const script = await load(`${RELEASES}/download/v${version}/install.sh`);
  const wait = () => {};
  process.on("SIGINT", wait);
  try {
    const status = await new Promise<number | null>((resolve, reject) => {
      const installer = spawn("sh", ["-s", "--", `v${version}`], {
        stdio: ["pipe", "inherit", "inherit"],
        env: { ...process.env, ...(force ? { ATOGAKI_FORCE: "1" } : {}) },
      });
      installer.on("error", reject);
      installer.on("close", resolve);
      // An installer that stops early is reported by its status.
      installer.stdin.on("error", () => {});
      installer.stdin.end(script);
    });
    if (status !== 0) throw new Error("the update was not finished");
  } finally {
    process.off("SIGINT", wait);
  }
}

/**
 * Updates Atogaki to the latest release, or only tells whether there is one.
 * The work is left to the installer of that release, which checks what it
 * downloads and keeps the old version until the new one has started.
 *
 * A checkout is only replaced with `force`, since whoever runs one is likely
 * to be working on it.
 * @throws when it cannot find out, may not update, or the installer fails.
 */
export async function update({ version, check = false, force = false, dir = import.meta.dirname }: UpdateOptions, say: Say): Promise<void> {
  const replaceable = await isFromInstaller(dir);
  if (!check && !force && !replaceable) {
    throw new Error("this atogaki was built from a checkout. Pull there and run `just install`, or get the latest release in its place with: atogaki update --force");
  }
  const latest = await latestVersion();
  const isNewer = compareVersions(latest, version) > 0;
  if (check || (!isNewer && !force)) {
    if (!isNewer) {
      say(latest === version ? `Atogaki ${version} is the latest version.` : `Atogaki ${version} is newer than the latest release, ${latest}.`);
      return;
    }
    say(`Atogaki ${latest} is out, and you have ${version}. What is new: ${CHANGELOG}`);
    say(replaceable ? "Get it with: atogaki update" : "This one was built from a checkout: pull there and run `just install`");
    return;
  }
  await runInstaller(latest, force);
}
