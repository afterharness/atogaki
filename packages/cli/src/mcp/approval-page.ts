import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { onScreenText, type Storyboard } from "@atogaki/schema";
import { visible } from "../ui/theme.js";

export type Decision = "approved" | "declined" | "expired";

/** A page that is open for one text, until someone decides. */
export interface ApprovalPage {
  /**
   * Its address. Whoever has it can approve the text, so it may only ever go
   * to the person: never into the result of a tool, or a log.
   */
  url: string;
  /** Whether a browser has loaded it. */
  wasSeen(): boolean;
  decision: Promise<Decision>;
  close(): void;
}

export interface ApprovalOptions {
  /** The storyboard as it would be drawn, with its policy applied. */
  board: Storyboard;
  /** Whether the text is still the one that the page shows. */
  isCurrent: () => Promise<boolean>;
  /** Records the approval. */
  approve: () => Promise<void>;
  /** How long to stay open without a decision, in milliseconds. */
  patience?: number;
}

/** Long enough to read hundreds of lines, and to be called away once. */
const PATIENCE = 30 * 60_000;

/** A form with one short field is all that is ever sent here. */
const BODY_LIMIT = 1024;

/** The page has no scripts and loads nothing. It can only send its form back to where it came from. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": POLICY,
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  // Not "no-referrer", with which browsers leave the origin out of the form that is checked below.
  "Referrer-Policy": "same-origin",
  Connection: "close",
};

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text from a session as text: no part of it can become markup, or hide. */
const escape = (text: string) => visible(text).replace(/[&<>"']/g, (char) => ENTITIES[char] as string);

const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<style>
:root{color-scheme:light dark;--line:light-dark(#d5dadd,#3a4247);--soft:light-dark(#5a656b,#abb4b9);--accent:light-dark(#1d6b82,#a4dded)}
body{max-width:52rem;margin:3rem auto;padding:0 1.25rem;font:1rem/1.5 system-ui,sans-serif}
h1{font-size:1.5rem;margin:0 0 .5rem}
p{margin:.5rem 0;color:var(--soft)}
ol{list-style:none;margin:2rem 0;padding:0;border-top:1px solid var(--line)}
li{display:grid;grid-template-columns:9rem 1fr;gap:1rem;padding:.4rem 0;border-bottom:1px solid var(--line)}
li span{color:var(--soft);overflow-wrap:anywhere}
pre{margin:0;font:.9rem/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
form{display:flex;gap:.75rem;margin:1.5rem 0 4rem}
button{font:inherit;padding:.6rem 1.2rem;border-radius:.4rem;border:1px solid var(--line);background:none;color:inherit;cursor:pointer}
button.yes{border-color:var(--accent);color:var(--accent);font-weight:600}
@media(max-width:36rem){li{grid-template-columns:1fr;gap:0}}
</style>
</head>
<body>
${body}
</body>
</html>
`;

const message = (title: string, text: string) => page(title, `<h1>${title}</h1>\n<p>${text}</p>`);

/** Every string that the video will show. None is left out or cut, however many there are. */
function listOf(board: Storyboard): string {
  const text = onScreenText(board);
  const hint = board.mode === "public" ? "<p>To hide all code, names, and text instead, choose Don&#39;t approve and ask for abstract mode.</p>" : "";
  return page(
    "Approve the text of a video",
    `<h1>Is all of this fine to publish?</h1>
<p>This is everything that the video &ldquo;${escape(board.title)}&rdquo; will show: ${text.length} pieces of text. Look for names, secrets, and code that should not be seen. Nothing is rendered until you approve it.</p>
<ol>
${text.map(({ step, text }) => `<li><span>${escape(step)}</span><pre>${escape(text)}</pre></li>`).join("\n")}
</ol>
${hint}
<form method="post"><button class="yes" name="decision" value="approve">Approve</button><button name="decision" value="decline">Don&#39;t approve</button></form>`,
  );
}

async function bodyOf(req: IncomingMessage): Promise<string | null> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > BODY_LIMIT) return null;
  }
  return body;
}

/**
 * Opens a page on this computer that lists all text of a video, with a button
 * to approve it.
 *
 * It only listens on this computer's own address, at a port that nobody can
 * know in advance, and answers only to an address with a secret in it. Any
 * website can send requests to a local port, so the names that the browser
 * gives for both sides are checked too. A page is good for one text: if that
 * changes, it can approve nothing any more.
 */
export async function openApprovalPage({ board, isCurrent, approve, patience = PATIENCE }: ApprovalOptions): Promise<ApprovalPage> {
  const path = Buffer.from(`/${randomBytes(32).toString("base64url")}`);
  const html = listOf(board);
  let decide: (decision: Decision) => void = () => {};
  const decision = new Promise<Decision>((resolve) => (decide = resolve));
  let seen = false;
  let host = "";

  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, content: string) => new Promise<void>((done) => void res.writeHead(status, HEADERS).end(content, done));
    const asked = Buffer.from(req.url ?? "");
    if (req.headers.host !== host || asked.length !== path.length || !timingSafeEqual(asked, path)) return send(404, message("Not found", "There is nothing here."));
    if (req.method !== "GET" && req.method !== "POST") return send(405, message("Not possible", "This page can only be read and answered."));
    const site = req.headers["sec-fetch-site"];
    if (req.method === "POST" && (req.headers.origin !== `http://${host}` || (site !== undefined && site !== "same-origin"))) return send(403, message("Not possible", "Only the page itself can answer."));

    if (!(await isCurrent())) return send(409, message("The text has changed", "This page shows an earlier text, so it cannot approve anything. Go back to your coding agent and ask for a new page."));
    if (req.method === "GET") {
      seen = true;
      return send(200, html);
    }
    const choice = new URLSearchParams((await bodyOf(req)) ?? "").get("decision");
    if (choice === "approve") {
      await approve();
      await send(200, message("Approved", "You can close this page and go back to your coding agent."));
      close("approved");
    } else if (choice === "decline") {
      await send(200, message("Not approved", "Nothing will be rendered. You can close this page and go back to your coding agent."));
      close("declined");
    } else {
      await send(400, message("Not possible", "That is not an answer."));
    }
  };

  const server = createServer((req, res) => {
    answer(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500, HEADERS);
      res.end();
    });
  });
  const close = (reason: Decision) => {
    clearTimeout(timer);
    decide(reason);
    server.close();
  };
  const timer = setTimeout(() => close("expired"), patience);
  timer.unref();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url: `http://${host}${path}`, wasSeen: () => seen, decision, close: () => close("expired") };
}
