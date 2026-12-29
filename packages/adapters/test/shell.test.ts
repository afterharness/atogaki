import { expect, test } from "vitest";
import type { EventOf } from "@atogaki/schema";
import { classify, heredocWrites, keyCommand, outputFailed, refineShell, splitCommand } from "../src/shell.js";

const shell = (command: string): EventOf<"shell"> => ({
  id: "7",
  agent: "main",
  t: 0,
  kind: "shell",
  command,
  class: classify(command),
});

test.each([
  ["pytest -q", "test"],
  ["cargo test --all", "test"],
  ["pnpm test", "test"],
  ["cd api && FOO=1 npx vitest run 2>&1 | tail -20", "test"],
  ["npm run test:unit", "test"],
  ["go test ./...", "test"],
  ["npm ci && npm test", "test"],
  ["uv run pytest tests/", "test"],
  ["npx tsc -b", "build"],
  ["make", "build"],
  ["prettier --write .", "format"],
  ["ruff check .", "lint"],
  ["npm install zod", "install"],
  ['git commit -m "fix: npm test"', "git"],
  ["node script.js", "run"],
  ["echo 'npm test'", "other"],
  ["cat > a.sh <<'E'\nnpm test\nE", "other"],
])("%s is %s", (command, expected) => {
  expect(classify(command)).toBe(expected);
});

test("operators inside quotes do not split", () => {
  expect(splitCommand(`grep "a|b" x && echo 'c;d'`).map((s) => s.text)).toEqual([
    `grep "a|b" x`,
    `echo 'c;d'`,
  ]);
});

test("failures hidden behind a pipe are found in the output", () => {
  expect(outputFailed("test", "Tests  2 failed | 9 passed")).toBe(true);
  expect(outputFailed("test", "Tests  0 failed | 9 passed")).toBe(false);
  expect(outputFailed("test", "ok, saw \"1 failed\" in a string")).toBe(false);
  expect(outputFailed("build", "src/a.ts(1,2): error TS2322: no")).toBe(true);
  expect(outputFailed("git", "3 failed")).toBe(false);
});

test("looking around becomes reads and searches", () => {
  const rows = refineShell(
    shell("cd app && sed -n '1,80p' src/a.ts src/b.ts; grep -rn 'limit' src | head"),
    new Set(),
  );
  expect(rows.map((row) => [row.kind, row.id])).toEqual([
    ["read", "7.1"],
    ["read", "7.2"],
    ["search", "7.3"],
  ]);
  expect(rows[0]).toMatchObject({ path: "app/src/a.ts" });
  expect(rows[2]).toMatchObject({ query: "limit" });
});

test("braces are written out, and patterns are not taken for files", () => {
  const rows = refineShell(shell("cd app && cat src/{a,b}.ts src/*.md && cd lib && cat x.ts"), new Set());
  expect(rows.map((row) => row.kind === "read" && row.path)).toEqual(["app/src/a.ts", "app/src/b.ts", "app/lib/x.ts"]);
  const last = refineShell(shell("cat lib/{c.ts,src/d.ts}"), new Set());
  expect(last.map((row) => row.kind === "read" && row.path)).toEqual(["lib/c.ts", "lib/src/d.ts"]);
});

test.each(["sed -i '' 's/a/b/' x.ts", "cat a.ts > b.ts", "cat a.ts && npm test", "find . -delete"])(
  "%s stays a shell event",
  (command) => {
    expect(refineShell(shell(command), new Set()).map((row) => row.kind)).toEqual(["shell"]);
  },
);

test("heredoc writes become edits, and the rest of the command survives", () => {
  const command = "cd pkg && mkdir -p src && cat > src/a.ts <<'E'\nconst a = 1;\nnpm test\nE\nnpx tsc -b";
  expect(heredocWrites(command)).toEqual([
    { path: "pkg/src/a.ts", append: false, lines: ["const a = 1;", "npm test"] },
  ]);
  const written = new Set<string>();
  const rows = refineShell(shell(command), written);
  expect(rows.map((row) => row.kind)).toEqual(["edit", "shell"]);
  expect(rows[0]).toMatchObject({ op: "create", added: 2 });
  expect(rows[1]).toMatchObject({ class: "build" });
  expect(JSON.stringify(rows[1])).not.toContain("const a");
  expect(refineShell(shell(command), written)[0]).toMatchObject({ op: "modify" });
});

test("fetches become network events", () => {
  expect(refineShell(shell("curl -sL https://example.com/a.md | head -5"), new Set())[0]).toMatchObject({
    kind: "net",
    method: "GET",
    host: "example.com",
  });
});

test.each([
  ["cd app && npx tsc -b && npx vitest run 2>&1 | tail -5", "vitest run"],
  ["FOO=1 pnpm test", "pnpm test"],
  ["git add -A && git commit -m x", "git add -A"],
])("the key command of %s", (command, key) => {
  expect(keyCommand(command)).toBe(key);
});

test("files written after a commit come after it", () => {
  const rows = refineShell(shell("git commit -qm x\ncat > b.ts <<'E'\nb\nE"), new Set());
  expect(rows.map((row) => row.kind)).toEqual(["shell", "edit"]);
});
