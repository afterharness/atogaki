/**
 * Reports how well an adapter reads the sessions on this machine, as counts only.
 *
 * Takes the id of a harness, and runs `open` and `capture` of its adapter on its
 * newest 20 sessions. Nothing of a session is printed but the names of tools that
 * the adapter does not know. An error is counted by its class, since its message
 * can quote a path or a part of the session.
 */
import * as adapters from "../packages/adapters/dist/index.js";

const NEWEST = 20;

const known = Object.values(adapters).filter((item) => typeof item?.open === "function" && typeof item?.list === "function");
const adapter = known.find(({ id }) => id === process.argv[2]);
if (!adapter) {
  console.error(`usage: node scripts/adapter-report.mjs <${known.map(({ id }) => id).join("|")}>`);
  process.exit(2);
}

/** Counts by name, most frequent first. */
class Tally extends Map {
  add(name) {
    this.set(name, (this.get(name) ?? 0) + 1);
  }

  print(title) {
    console.log(`\n${title}${this.size === 0 ? ": none" : ""}`);
    for (const [name, count] of [...this].sort((a, b) => b[1] - a[1])) console.log(`  ${String(count).padStart(6)}  ${name}`);
  }
}

/**
 * A tool's name comes from the session, so anything that does not look like one
 * stays hidden. Adapters write the tools of MCP servers as `server: tool`.
 */
const toolName = (name) => (/^[\w.:/-]{1,80}( [\w.:/-]{1,80})?$/.test(name) ? name : "(not a plain name)");

const kinds = new Tally();
const tools = new Tally();
const thrown = new Tally();
let unopened = 0;
let homeless = 0;
const refs = (await adapter.list()).sort((a, b) => b.updated - a.updated).slice(0, NEWEST);
for (const listed of refs) {
  try {
    const opened = await adapter.open(listed.path);
    if (!opened) unopened++;
    // Sessions in a database share one path, which `open` does not take.
    const ref = opened ?? listed;
    if (!ref.cwd) homeless++;
    for (const event of (await adapters.capture(adapter, ref)).events) {
      kinds.add(event.kind);
      if (event.kind === "tool") tools.add(toolName(event.name));
    }
  } catch (error) {
    thrown.add(error instanceof Error ? error.constructor.name : typeof error);
  }
}

console.log(`${adapter.name}: ${refs.length} sessions`);
console.log(`  ${String(unopened).padStart(6)}  that \`open\` did not recognize, read as \`list\` gave them`);
console.log(`  ${String(homeless).padStart(6)}  without a working directory`);
kinds.print("Events by kind");
tools.print("Tools left as `tool`");
thrown.print("Sessions that threw, by class of error");
