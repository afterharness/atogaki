import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pictures, render } from "@atogaki/render";
import { onScreenText, type Storyboard } from "@atogaki/schema";
import type { BoardView } from "../src/mcp/view.js";
import { approve, openProject, textHash } from "../src/store.js";
import { Desk, type Era, type OnLink } from "./desk.js";

/** Everything but the browser is real: a render only leaves a short test film where the video should be. */
vi.mock("@atogaki/render", async (original) => ({ ...(await original<typeof import("@atogaki/render")>()), render: vi.fn(), pictures: vi.fn() }));

type Approval = { status: "approved" | "declined" | "waiting"; next: string };
type JobView = { job: string; state: string; percent: number; file: string; notes: string[]; error?: string };

let desk: Desk;
let planned: BoardView;
/** Links that the client was given. */
let links: string[];

const accept: OnLink = ({ url }) => (links.push(url), { action: "accept" });
const board = async () => (await openProject(desk.storyboard())).board;
const ask = (more: object = {}) => desk.call<Approval>("request_approval", { project: "mine", version: planned.version, ...more });
const start = (more: object = {}) => desk.call<JobView>("render_video", { project: "mine", version: planned.version, ...more });
const edit = (edits: object[]) => desk.call("edit_storyboard", { project: "mine", base_version: planned.version, edits });

/** Presses a button on the page, as a browser would. */
const press = (url: string, decision = "approve", headers: Record<string, string> = {}) =>
  fetch(url, { method: "POST", body: new URLSearchParams({ decision }), headers: { origin: new URL(url).origin, "sec-fetch-site": "same-origin", ...headers } });

/** Sends a request with a Host of its own, which `fetch` does not allow. */
const visit = (url: string, host: string) =>
  new Promise<number>((done, fail) => {
    request(url, { headers: { host } }, (res) => (res.resume(), done(res.statusCode ?? 0))).on("error", fail).end();
  });

const reel = join(mkdtempSync(join(tmpdir(), "atogaki-")), "reel.mp4");

const still = join(dirname(reel), "still.png");

beforeAll(() => {
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=1", "-pix_fmt", "yuv420p", reel]);
  execFileSync("ffmpeg", ["-v", "error", "-i", reel, "-frames:v", "1", still]);
});
afterAll(() => rmSync(dirname(reel), { recursive: true }));

const film = async (output: string) => {
  copyFileSync(reel, output);
  return output;
};

/** Makes renders go on until they are stopped, or let go. */
function hold(): () => void {
  let release = () => {};
  const free = new Promise<void>((resolve) => (release = resolve));
  vi.mocked(render).mockImplementation(async (_dir, { output, signal, onProgress }) => {
    onProgress?.(40);
    await Promise.race([free, new Promise((_, stop) => signal?.addEventListener("abort", () => stop(signal.reason)))]);
    return film(output);
  });
  return release;
}

beforeEach(async () => {
  links = [];
  desk = new Desk();
  await desk.connect("modern", { onLink: accept });
  planned = (await desk.call("plan_video", { session: "latest" })).data;
  vi.mocked(render).mockReset().mockImplementation((_dir, { output }) => film(output));
  vi.mocked(pictures).mockReset().mockImplementation(async (folder, at) => ({ folder, files: new Map(at.map((second) => [second, still])) }));
});

afterEach(() => desk.close());

describe("request_approval", () => {
  it.each(["modern", "legacy"] as Era[])("sends %s clients a link, and only believes the button on its page", async (era) => {
    await desk.connect(era, { onLink: accept });
    // The client said yes at once, as a hook can do without the person.
    expect((await ask()).data.status).toBe("waiting");
    expect((await start()).text).toContain("has not approved");
    const [url] = links as [string];
    expect((await fetch(url)).status).toBe(200);
    // The page was seen, so there is no need for another link.
    expect((await ask()).data.status).toBe("waiting");
    expect(links).toHaveLength(1);
    expect((await press(url)).status).toBe(200);
    expect((await ask()).data.status).toBe("approved");
    expect(render).not.toHaveBeenCalled();
    await expect(fetch(url)).rejects.toThrow();
  });

  it("answers as soon as the person decides", async () => {
    await desk.connect("modern", { patience: 20_000, onLink: ({ url }) => (setTimeout(() => void press(url), 100), { action: "accept" }) });
    const began = performance.now();
    expect((await ask()).data.status).toBe("approved");
    expect(performance.now() - began).toBeLessThan(5000);
  });

  it("never tells the agent the address or the code", async () => {
    const answers = [await ask(), await ask({ ask_again: true }), await start()];
    const said = JSON.stringify(answers);
    expect(links.length).toBeGreaterThan(0);
    for (const url of links) for (const part of [new URL(url).pathname, new URL(url).port]) expect(said).not.toContain(part);
    expect(said).not.toContain(textHash(await board()));
  });

  it("takes a no for an answer until someone changes their mind", async () => {
    await ask();
    await press(links[0] as string, "decline");
    expect((await ask()).data.status).toBe("declined");
    expect((await start()).failed).toBe(true);
    expect(links).toHaveLength(1);
    await ask({ ask_again: true });
    expect(links).toHaveLength(2);
    await press(links[1] as string);
    expect((await ask()).data.status).toBe("approved");
  });

  it.each([["decline", "declined"], ["cancel", "waiting"]] as const)("counts a link that was answered with %s as no approval", async (action, status) => {
    await desk.connect("modern", { onLink: () => ({ action }) });
    expect((await ask()).data.status).toBe(status);
    expect((await start()).failed).toBe(true);
  });

  it.each(["modern", "legacy"] as Era[])("sends the person to their terminal when a %s client shows no links", async (era) => {
    await desk.connect(era);
    const { data } = await ask();
    expect(data).toMatchObject({ status: "waiting", next: expect.stringContaining("atogaki review mine") });
    expect(data.next).not.toContain("--approve");
    await approve(await board());
    expect((await ask()).data.status).toBe("approved");
  });

  it("does not ask for text that could not be rendered", async () => {
    desk.policy(desk.repo, { blocklist: ["limit"] });
    const { failed, text } = await ask();
    expect(failed).toBe(true);
    expect(text).toContain("blocklist");
    expect(links).toEqual([]);
  });
});

describe("the page", () => {
  const change = (edit: (board: Storyboard) => void) => {
    const changed = JSON.parse(readFileSync(desk.storyboard(), "utf8")) as Storyboard;
    edit(changed);
    writeFileSync(desk.storyboard(), JSON.stringify(changed));
  };
  const isApproved = async () => (await ask()).data.status === "approved";

  it("shows every string as text, and loads nothing", async () => {
    change((board) => {
      if (board.steps[0]?.action === "prompt") board.steps[0].data.text = `<script>alert(1)</script> "&amp;" \u001b[8mhidden\u202e`;
    });
    planned = (await desk.call("get_storyboard", { project: "mine" })).data;
    await ask();
    const answer = await fetch(links[0] as string);
    const html = await answer.text();
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &quot;&amp;amp;&quot; ␛[8mhidden&lt;U+202E&gt;");
    expect(html.match(/<li>/g)).toHaveLength(onScreenText(await board()).length);
    expect(html).not.toMatch(/https?:|src=|url\(/);
    expect(answer.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(answer.headers.get("cache-control")).toBe("no-store");
  });

  it("answers nobody but the person's own browser", async () => {
    await ask();
    const [url] = links as [string];
    const { origin, host, port } = new URL(url);
    expect(new URL(url).hostname).toBe("127.0.0.1");
    expect((await fetch(`${origin}/`)).status).toBe(404);
    expect((await fetch(`${url}x`)).status).toBe(404);
    expect(await visit(url, `evil.example:${port}`)).toBe(404);
    expect(await visit(url, host)).toBe(200);
    expect((await press(url, "approve", { origin: "https://evil.example" })).status).toBe(403);
    expect((await press(url, "approve", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await fetch(url, { method: "POST", body: "decision=approve" })).status).toBe(403);
    expect((await fetch(url, { method: "PUT" })).status).toBe(405);
    expect((await press(url, "maybe")).status).toBe(400);
    expect((await fetch(`${url}?decision=approve`)).status).toBe(404);
    expect(await isApproved()).toBe(false);
  });

  it("cannot approve a text that has changed since", async () => {
    await ask();
    const [url] = links as [string];
    change((board) => {
      if (board.steps[0]?.action === "prompt") board.steps[0].data.text = "Something else";
    });
    expect((await press(url)).status).toBe(409);
    planned = (await desk.call("get_storyboard", { project: "mine" })).data;
    expect(planned.approved).toBe(false);
    expect((await start()).failed).toBe(true);
    // The new text gets a page of its own, and the old one is gone.
    await ask();
    expect(links).toHaveLength(2);
    await expect(fetch(url)).rejects.toThrow();
  });

  it("is gone when the connection is", async () => {
    await ask();
    await desk.disconnect();
    await expect(fetch(links[0] as string)).rejects.toThrow();
  });
});

describe("render_video", () => {
  const follow = async (job: string) => {
    for (;;) {
      const { data } = await desk.call<JobView>("render_status", { job });
      if (!["queued", "running"].includes(data.state)) return data;
    }
  };

  it("renders nothing that is not approved, whatever happened before", async () => {
    const other = structuredClone(await board());
    if (other.steps[0]?.action === "prompt") other.steps[0].data.text = "Something else";
    await approve(other);
    expect((await start()).text).toContain("request_approval");
    // Approved, and then changed: the edit gives a version with other text.
    await approve(await board());
    const spare = planned.steps.slice(1, -1).find(({ action }) => action === "read" || action === "search" || action === "web");
    planned = (await edit([{ kind: "remove_step", step: spare!.id }])).data;
    expect((await start()).text).toContain("request_approval");
    expect((await start({ version: 1 })).text).toContain("version 2 now, not 1");
    // A policy that came later hides the text, and nobody approved it like that.
    desk.policy(desk.repo, { policy: "abstract" });
    expect((await start()).failed).toBe(true);
    desk.policy(desk.repo, { policy: "deny" });
    expect((await start()).text).toContain("not allowed");
    expect(render).not.toHaveBeenCalled();
  });

  it("makes the video of approved text, also in another look", async () => {
    await approve(await board());
    planned = (await edit([{ kind: "set_look", theme: "night" }])).data;
    const { data } = await start({ size: "1:1" });
    expect(data).toMatchObject({ file: expect.stringMatching(/repo\/.+-1x1\.mp4$/) });
    expect(await follow(data.job)).toMatchObject({ state: "done", percent: 100, file: data.file, notes: [] });
    expect(existsSync(data.file)).toBe(true);
  });

  it("never replaces a file unless it is told to", async () => {
    await approve(await board());
    const file = join(desk.repo, "reel.gif");
    writeFileSync(file, "mine");
    expect((await start({ file: "reel.gif" })).text).toContain("already");
    expect((await start({ file: "reel.gif", format: "mp4" })).text).toContain("gif");
    expect(readFileSync(file, "utf8")).toBe("mine");
    expect((await follow((await start({ file: "reel.gif", overwrite: true })).data.job)).state).toBe("done");
    // Whatever name it is given, it only writes videos.
    expect((await start({ file: "package.json" })).data.file).toBe(join(desk.repo, "package.json.mp4"));
  });

  it("does one at a time, and follows and stops each", async () => {
    await approve(await board());
    const release = hold();
    const [first, second, third] = [(await start({ file: "a" })).data, (await start({ file: "b" })).data, (await start({ file: "c" })).data];
    expect((await start({ file: "a", overwrite: true })).text).toContain("already making");
    await vi.waitFor(async () => expect((await desk.call<JobView>("render_status", { job: first.job })).data).toMatchObject({ state: "running", percent: 40 }), 5000);
    expect((await desk.call<JobView>("render_status", { job: second.job })).data.state).toBe("queued");
    expect((await desk.call<JobView>("stop_render", { job: second.job })).data.state).toBe("stopped");
    expect((await desk.call<JobView>("stop_render", { job: first.job })).data.state).toBe("stopped");
    release();
    expect((await follow(third.job)).state).toBe("done");
    expect(readdirSync(desk.repo).filter((name) => name.endsWith(".mp4"))).toEqual(["c.mp4"]);
    expect((await desk.call("render_status", { job: "nothing" })).text).toContain("no job nothing");
  });

  it("says why a render failed, and goes on with the next", async () => {
    await approve(await board());
    vi.mocked(render).mockRejectedValueOnce(new Error("render failed: no browser"));
    const [bad, good] = [(await start({ file: "a" })).data, (await start({ file: "b" })).data];
    expect(await follow(bad.job)).toMatchObject({ state: "failed", error: expect.stringContaining("no browser") });
    expect((await follow(good.job)).state).toBe("done");
  });

  it("stops, and cleans up, when the client leaves", async () => {
    await approve(await board());
    hold();
    await start();
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    await desk.disconnect();
    expect(readdirSync(join(desk.root, "home", "sessions", "mine")).filter((name) => name.startsWith("composition-"))).toEqual([]);
    expect(readdirSync(desk.repo).filter((name) => name.endsWith(".mp4"))).toEqual([]);
  });
});

describe("preview_frames", () => {
  type Content = { type: string; text?: string; data?: string; mimeType?: string }[];
  const frames = async (more: object = {}) => {
    const { content, isError } = await desk.client.callTool({ name: "preview_frames", arguments: { project: "mine", version: planned.version, ...more } });
    const [text, image] = content as Content;
    return { failed: isError === true, text: text?.text ?? "", image };
  };

  it("draws nothing before the text is approved", async () => {
    expect(await frames()).toMatchObject({ failed: true, text: expect.stringContaining("request_approval"), image: undefined });
    expect(pictures).not.toHaveBeenCalled();
  });

  it("returns one picture, and says which steps are on it", async () => {
    await approve(await board());
    const { text, image } = await frames();
    expect(image).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    expect(Buffer.from(image?.data ?? "", "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
    for (const { id } of planned.steps) expect(text).toContain(`${id} at`);
    expect((await frames({ steps: ["s2"] })).text).toMatch(/1 in a row: s2 at [\d.]+ s\.$/);
    expect((await frames({ steps: ["s99"] })).text).toContain("no step s99");
    expect(readdirSync(join(desk.root, "home", "sessions", "mine")).filter((name) => name.startsWith("composition-"))).toEqual([]);
  });

  it("shows a part of a long film, from its beginning to its end", async () => {
    const long = await board();
    const [first, second] = [long.steps[0]!, long.steps[1]!];
    writeFileSync(desk.storyboard(), JSON.stringify({ ...long, steps: [first, ...Array.from({ length: 40 }, (_, index) => ({ ...second, id: `s${index + 100}`, seconds: 1 })), { ...long.steps.at(-1), id: "s200" }] }));
    planned = (await desk.call("get_storyboard", { project: "mine" })).data;
    await approve(await board());
    const { text } = await frames();
    expect(text.match(/ at /g)).toHaveLength(24);
    expect(text).toContain(`${first.id} at`);
    expect(text).toContain("s200 at");
    expect(text).toContain("18 more steps");
  });

  it("stops, and cleans up, when the client leaves", async () => {
    await approve(await board());
    let stopped = false;
    vi.mocked(pictures).mockImplementation((_dir, _at, signal) => new Promise((_, stop) => signal?.addEventListener("abort", () => ((stopped = true), stop(signal.reason)))));
    const asked = frames().catch(() => "gone");
    await vi.waitFor(() => expect(pictures).toHaveBeenCalled());
    await desk.disconnect();
    expect(await asked).toBe("gone");
    expect(stopped).toBe(true);
    expect(readdirSync(join(desk.root, "home", "sessions", "mine")).filter((name) => name.startsWith("composition-"))).toEqual([]);
  });

  it("waits its turn when something is rendering", async () => {
    await approve(await board());
    hold();
    const { job } = (await start()).data;
    expect(await frames()).toMatchObject({ failed: true, text: expect.stringContaining(job) });
  });
});
