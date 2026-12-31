import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport, type ElicitRequestURLParams, type ElicitResult } from "@modelcontextprotocol/client";
import * as sdk from "@modelcontextprotocol/server";
import { serveStdio, type StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import { createServer, Session } from "../src/mcp/server.js";
import type { BoardView } from "../src/mcp/view.js";

const FIXTURE = readFileSync(new URL("../../adapters/test/fixtures/claude-code/fixture-claude.jsonl", import.meta.url), "utf8");

export type Era = "legacy" | "modern";

/** What a client does when it is given a link. A client without this cannot show any. */
export type OnLink = (params: ElicitRequestURLParams) => Promise<ElicitResult> | ElicitResult;

/** A computer with two sessions in two folders, and a coding agent that uses the server. */
export class Desk {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), "atogaki-")));
  readonly repo = join(this.root, "repo");
  readonly #saved = { ...process.env };
  client!: Client;
  session!: Session;
  #connection: StdioServerHandle | undefined;

  constructor() {
    mkdirSync(join(this.repo, "packages", "api"), { recursive: true });
    mkdirSync(join(this.root, "other"));
    // Nothing of the developer's own may be found, or touched.
    const at = (name: string) => join(this.root, name);
    Object.assign(process.env, { HOME: this.root, ATOGAKI_HOME: at("home"), CLAUDE_CONFIG_DIR: at("claude"), CODEX_HOME: at("codex"), PI_CODING_AGENT_DIR: at("pi"), XDG_DATA_HOME: at("data") });
    this.saveSession("mine", this.repo, "Add rate limiting for heron");
    this.saveSession("elsewhere", at("other"), "Secret project");
  }

  /** Saves a session as Claude Code would, with the folder that it ran in. */
  saveSession(id: string, cwd: string, title: string): void {
    const dir = join(this.root, "claude", "projects", id);
    mkdirSync(dir, { recursive: true });
    const rows = FIXTURE.replaceAll("/Users/sam/code/api", cwd).replaceAll("fixture-claude", id).trimEnd();
    writeFileSync(join(dir, `${id}.jsonl`), `${rows}\n${JSON.stringify({ type: "ai-title", aiTitle: title, sessionId: id })}\n`);
  }

  async connect(era: Era = "modern", { onLink, patience = 50 }: { onLink?: OnLink; patience?: number } = {}): Promise<void> {
    await this.disconnect();
    const [ours, theirs] = InMemoryTransport.createLinkedPair();
    this.session = new Session({ patience });
    this.#connection = serveStdio(() => createServer(sdk, { version: "1.2.3", folder: this.repo, session: this.session }), { transport: theirs });
    this.client = new Client({ name: "test", version: "1" }, { capabilities: onLink ? { elicitation: { url: {} } } : {}, versionNegotiation: { mode: era === "legacy" ? "legacy" : { pin: "2026-07-28" } } });
    if (onLink) this.client.setRequestHandler("elicitation/create", async ({ params }) => onLink(params as ElicitRequestURLParams));
    await this.client.connect(ours);
  }

  async disconnect(): Promise<void> {
    await this.session?.end();
    await this.client?.close();
    await this.#connection?.close();
  }

  /** Calls a tool, and gives what it says in both forms. */
  async call<T = BoardView>(name: string, args: Record<string, unknown> = {}): Promise<{ data: T; text: string; failed: boolean }> {
    const { structuredContent, content, isError } = await this.client.callTool({ name, arguments: args });
    return { data: structuredContent as T, text: (content as { text: string }[]).map(({ text }) => text).join("\n"), failed: isError === true };
  }

  policy(folder: string, value: unknown): void {
    mkdirSync(join(folder, ".atogaki"), { recursive: true });
    writeFileSync(join(folder, ".atogaki", "policy.json"), JSON.stringify(value));
  }

  storyboard(project = "mine"): string {
    return join(this.root, "home", "sessions", project, "storyboard.json");
  }

  async close(): Promise<void> {
    await this.disconnect();
    process.env = { ...this.#saved };
    rmSync(this.root, { recursive: true, force: true });
  }
}
