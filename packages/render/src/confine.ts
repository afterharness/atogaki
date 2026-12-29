import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

/**
 * Loaded into the renderer's process ahead of its own code, to cut the browser
 * that it starts off from the network.
 *
 * A page's own policy cannot do that. It stops requests, but pack code could
 * still put the text of a session into an address and go there, or send it over
 * WebRTC. The renderer has no setting for the browser's flags, so they are
 * added here, where every program that it starts comes through.
 */

/**
 * Nothing listens at this proxy, and only this computer is reached without it,
 * which is where the page comes from. Names are not looked up either, as a
 * name can carry data too.
 */
const OFFLINE = [
  "--proxy-server=http://127.0.0.1:1",
  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
];

/** The arguments of a program about to start, with those that take away its network if it is a browser or a container. */
export function confined(command: string, args: readonly string[]): string[] {
  if (args.some((arg) => arg.startsWith("--remote-debugging-"))) return [...args, ...OFFLINE];
  if (/(^|[\\/])docker(\.exe|\.cmd)?$/.test(command) && args[0] === "run") return ["run", "--network=none", ...args.slice(1)];
  return [...args];
}

const { spawn } = childProcess;
childProcess.spawn = ((command: string, args?: unknown, ...rest: unknown[]) =>
  (spawn as (...all: unknown[]) => unknown)(command, Array.isArray(args) ? confined(command, args as string[]) : args, ...rest)) as typeof spawn;
syncBuiltinESMExports();
