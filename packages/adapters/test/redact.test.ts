import { expect, test } from "vitest";
import { formatSession, type Session, type SessionEvent } from "@atogaki/schema";
import { hasBlockedName, redactor, redactSession } from "../src/redact.js";

const clean = redactor({ home: "/Users/sam", blocklist: ["Acme Corp", "zephyr"] });

/** Assembled at run time so secret scanners do not flag this file. */
const SECRETS = [
  "AKIA" + "IOSFODNN7EXAMPLE",
  "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8",
  "sk-" + "proj-abc123DEF456ghi789JKL012",
  "xoxb-" + "1234567890-abcdefghij",
  "eyJhbGciOiJIUzI1NiJ9." + "eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmN",
  "postgres://admin:hunter2@db.example.com:5432/app",
  "https://user:pa55word@example.com/x",
  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  "sam@example.com",
  "192.168.1.20",
  "vault.prod.internal",
];

test.each(SECRETS)("removes %s", (secret) => {
  expect(clean(`before ${secret} after`)).toMatch(/^before \[[a-z ]+\] after$/);
});

test.each([
  ['password: "hunter2!"', 'password: "[secret]"'],
  ["DB_PASSWORD=hunter2 npm start", "DB_PASSWORD=[secret] npm start"],
  ["curl -H 'Authorization: Bearer abc.def-123456'", "curl -H 'Authorization: Bearer [token]'"],
  ["mysql --password hunter2", "mysql --password [secret]"],
  ["/Users/sam/code/a.ts", "~/code/a.ts"],
  ["/home/other/code", "~/code"],
  ["for ACME CORP and Zephyr-api", "for [name] and [name]-api"],
])("%s", (input, output) => {
  expect(clean(input)).toBe(output);
});

test.each([
  "const token = readToken(input);",
  "18b4760c2f1d4e5a9b8c7d6e5f4a3b2c1d0e9f8a",
  "72d82af5-bda9-4e27-b237-b4c5265c502e",
  "packages/adapters/src/claude-code/index.ts",
  "export function describeRateLimiterConfiguration() {",
  "npm install @fontsource/jetbrains-mono",
  "zephyrs",
])("leaves ordinary text alone: %s", (text) => {
  expect(clean(text)).toBe(text);
});

test("a private key is removed line by line", () => {
  const key = ["-----BEGIN RSA " + "PRIVATE KEY-----", "MIIabc", "short", "-----END RSA PRIVATE KEY-----"];
  expect(clean(["a", ...key, "b"].join("\n")).split("\n")).toEqual([
    "a", "[secret]", "[secret]", "[secret]", "[secret]", "b",
  ]);
});

test("no planted secret survives in any field of any event kind", () => {
  const base = { id: "1", agent: "main", t: 0 } as const;
  for (const secret of [...SECRETS, "Zephyr"]) {
    const events: SessionEvent[] = [
      { ...base, kind: "prompt", text: secret },
      { ...base, kind: "say", text: secret },
      { ...base, kind: "read", path: `x/${secret}` },
      { ...base, kind: "search", query: secret },
      {
        ...base,
        kind: "edit",
        path: `x ${secret}`,
        op: "modify",
        added: 1,
        removed: 0,
        hunks: [[{ op: "+", text: secret }]],
      },
      { ...base, kind: "shell", command: `run ${secret}`, class: "run", tail: ["ok", secret] },
      { ...base, kind: "net", method: "GET", host: secret },
      { ...base, kind: "agent", op: "spawned", role: secret },
      { ...base, kind: "plan", tasks: [secret], done: 0, total: 1 },
      { ...base, kind: "gate", op: "asked", what: secret },
      { ...base, kind: "tool", name: "x", summary: secret },
    ];
    const session: Session = {
      header: {
        v: 1,
        harness: "test",
        title: secret,
        fidelity: { time: true, output: true, hunks: true, agents: true },
      },
      events,
    };
    const text = formatSession(redactSession(session, { blocklist: ["zephyr"] }));
    expect(text).not.toContain(secret);
  }
});

test("finds names that were put on the blocklist after a text was redacted, but not its own words", () => {
  expect(hasBlockedName("fix the Falcon login", ["falcon"])).toBe(true);
  expect(hasBlockedName("fix the falconry login", ["falcon"])).toBe(false);
  expect(hasBlockedName("ask [name] for the [private host]", ["name", "private host"])).toBe(false);
  expect(hasBlockedName("anything", [])).toBe(false);
});
