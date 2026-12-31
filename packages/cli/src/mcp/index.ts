import { once } from "node:events";
import type { Output } from "../output.js";
import { installAddon, loadSdk, removeAddon } from "./addon.js";
import { createServer, Session } from "./server.js";

/** How to let Claude Code use the server, in every folder. */
const CONNECT = "claude mcp add --scope user atogaki -- atogaki mcp";

/** The same for other agents. */
const GUIDE = "https://atogaki.dev/mcp/";

/**
 * Serves the tools to the coding agent that started this process, until it
 * closes the connection. Renders that are not finished end with it.
 *
 * Standard output belongs to the protocol, and a single other line on it can
 * end the connection. So whatever writes to the console, in Atogaki or in a
 * package it uses, goes to standard error instead.
 *
 * @throws when the add-on is missing, or a person started it, who would only
 * see it wait.
 */
async function serve(version: string): Promise<void> {
  const sdk = await loadSdk();
  if (process.stdin.isTTY) throw new Error(`coding agents start this command themselves. To add it to Claude Code, run: ${CONNECT}\nFor other agents, see ${GUIDE}`);
  console.log = console.info = console.debug = console.error;
  const folder = process.cwd();
  const session = new Session();
  const connection = sdk.serveStdio(() => createServer(sdk, { version, folder, session }), { onerror: (error) => console.error(`atogaki: ${error.message}`) });
  await Promise.race([once(process.stdin, "close"), once(process, "SIGTERM"), once(process, "SIGINT")]);
  await connection.close();
  // Nobody is left to hear about a render, and it would keep the computer busy.
  await session.end();
  process.stdin.destroy();
}

/**
 * The server for coding agents, which is an add-on: Atogaki comes without it,
 * and only adds it when someone asks. It never changes the settings of an
 * agent, and only says how to.
 */
export async function mcp(command: string | undefined, version: string, out: Output): Promise<void> {
  switch (command) {
    case undefined:
      return serve(version);
    case "install": {
      out.line("Downloading the MCP add-on...");
      out.done(`Installed the MCP add-on in ${await installAddon()}`);
      out.next("No agent uses it yet. To add it to Claude Code, run", CONNECT);
      out.line(`For other agents, see ${GUIDE}`);
      return;
    }
    case "remove":
      if (await removeAddon()) out.done("Removed the MCP add-on.");
      else out.note("The MCP add-on is not installed.");
      out.next("If you added it to Claude Code, take it out there too, with", "claude mcp remove atogaki");
      return;
    default:
      throw new Error("the mcp commands are install and remove; coding agents start the server with `atogaki mcp`");
  }
}
