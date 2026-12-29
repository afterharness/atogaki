import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Marks files written by Atogaki, so an update never replaces anything else. */
const MARK = "<!-- written by atogaki reel install -->";

const config = (home: string) => process.env.XDG_CONFIG_HOME ?? join(home, ".config");

/** Where each harness looks for the user's own commands, and how to call one. */
const HARNESSES: Record<string, { name: string; file: (home: string) => string; call: string; skill?: boolean }> = {
  "claude-code": {
    name: "Claude Code",
    file: (home) => join(process.env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "commands", "reel.md"),
    call: "/reel",
  },
  // Codex has retired custom prompts; skills are what it reads now.
  codex: { name: "Codex", file: (home) => join(home, ".agents", "skills", "reel", "SKILL.md"), call: "$reel", skill: true },
  opencode: { name: "OpenCode", file: (home) => join(config(home), "opencode", "commands", "reel.md"), call: "/reel" },
  pi: {
    name: "Pi",
    file: (home) => join(process.env.PI_CODING_AGENT_DIR ?? join(home, ".pi", "agent"), "prompts", "reel.md"),
    call: "/reel",
  },
};

const DESCRIPTION = "Turn this coding session into a short video with Atogaki";

/**
 * The instructions an agent follows for `/reel`.
 *
 * The agent helps to choose, since it knows which parts of the session
 * mattered. It writes nothing: what is on screen comes from the transcript,
 * and approval stays with the person.
 */
const STEPS = `Make a short video of the work done in this session with the \`atogaki\` command line tool.

1. Run \`atogaki plan latest\`, and add any options the user gave you, such as \`--cut teaser\`, \`--commit <sha>\`, or \`--pack terminal\`. It prints the steps and the path of a \`storyboard.json\`. Check that the steps are from this session. If they are not, run \`atogaki plan <session id>\` with the right one.
2. Read \`storyboard.json\` and edit only that file, and only to choose:
   - Delete steps that are beside the point. Keep the first and the last. Keep a failure if you keep what fixed it.
   - Change \`seconds\` where a step deserves more or less time. Most should stay near one second, and edits between two and five, so the code can be read.
   - Set \`"spotlight": true\` on the one edit that mattered most, and remove it elsewhere.
   - Shorten the opening prompt by cutting sentences from it. Do not reword it.
3. Leave everything else alone. Do not add captions, titles, or explanations, and do not change commands, output, code, numbers, or outcomes: the video shows what really happened, and nothing else.
4. Run \`atogaki validate\` and fix what it reports.
5. Run \`atogaki review\`. It lists every string that will appear on screen. Show the user the full list and ask whether it is fine to publish. Never approve it yourself.
6. When the user has said yes, run the \`atogaki review --approve <code>\` line that the tool printed, then \`atogaki render\`, and tell the user where the video is. If the text changes after that, start again at step 4.

If \`atogaki\` says that videos are not allowed for this repo, stop and pass on the reason.`;

function commandFile(id: string): string {
  const { skill } = HARNESSES[id] as (typeof HARNESSES)[string];
  const head = skill ? `name: reel\ndescription: ${DESCRIPTION}. Use when the user asks for a reel or video of the session.` : `description: ${DESCRIPTION}`;
  const options = skill ? "" : "\n\nOptions from the user: $ARGUMENTS";
  return `---\n${head}\n---\n${MARK}\n\n${STEPS}${options}\n`;
}

/**
 * Writes the reel command into a harness's own command folder.
 * @returns where it went and how to call it.
 * @throws when the harness is unknown, or someone else's file is in the way.
 */
export async function installReel(id: string | undefined, home = homedir()): Promise<{ file: string; call: string; name: string }> {
  const harness = HARNESSES[id ?? ""];
  if (!harness) throw new Error(`install for which harness? One of ${Object.keys(HARNESSES).join(", ")}`);
  const file = harness.file(home);
  const existing = await readFile(file, "utf8").catch(() => null);
  if (existing !== null && !existing.includes(MARK)) throw new Error(`${file} already exists and is not from Atogaki; move it away first`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, commandFile(id as string));
  return { file, call: harness.call, name: harness.name };
}
