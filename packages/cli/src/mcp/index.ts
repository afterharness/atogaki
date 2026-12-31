import { once } from "node:events";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";

/**
 * Serves the tools to the coding agent that started this process, until it
 * closes the connection.
 *
 * Standard output belongs to the protocol, and a single other line on it can
 * end the connection. So whatever writes to the console, in Atogaki or in a
 * package it uses, goes to standard error instead.
 *
 * @throws when a person started it, who would only see it wait.
 */
export async function serve(version: string): Promise<void> {
  if (process.stdin.isTTY) {
    throw new Error("this command is for coding agents, which start it themselves. To add it to Claude Code, run: claude mcp add atogaki -- atogaki mcp");
  }
  console.log = console.info = console.debug = console.error;
  const folder = process.cwd();
  const connection = serveStdio(() => createServer({ version, folder }), { onerror: (error) => console.error(`atogaki: ${error.message}`) });
  await once(process.stdin, "close");
  await connection.close();
}
