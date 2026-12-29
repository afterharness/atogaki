import { expect, test } from "vitest";
import type { EventOf } from "@atogaki/schema";
import { classify, refineShell } from "../src/shell.js";

/** Runs a Python script in a folder, and then the tests. */
const python = (body: string, tail?: string[]): EventOf<"shell"> => {
  const command = `cd pkg && python3 - <<'E'\n${body}\nE\nnpx vitest run`;
  return { id: "7", agent: "main", t: 0, kind: "shell", command, class: classify(command), ...(tail ? { tail } : {}) };
};

const kinds = (body: string, tail?: string[]) => refineShell(python(body, tail), new Set()).map((row) => row.kind);

test("replacements made by a script become patches of the file", () => {
  const body = `p='src/a.ts'; s=open(p).read()
s=s.replace('''let a = 1;
let b;''','''let a = 2;
let b;''',1).replace("x\\n", "y\\n")
open(p,'w').write(s)`;
  const rows = refineShell(python(body), new Set());
  expect(rows.map((row) => row.kind)).toEqual(["edit", "shell"]);
  expect(rows[0]).toMatchObject({
    path: "pkg/src/a.ts",
    op: "modify",
    added: 2,
    removed: 2,
    hunks: [
      [{ op: "-", text: "let a = 1;" }, { op: "+", text: "let a = 2;" }, { op: " ", text: "let b;" }],
      [{ op: "-", text: "x" }, { op: "+", text: "y" }],
    ],
  });
});

test("replacements are found when a helper makes them", () => {
  const body = `def sub(p,*prs):
    s=open(p).read()
    for a,b in prs: s=s.replace(a,b)
    open(p,'w').write(s)
sub('a.ts',('old','new'),
  ('one','two'))`;
  expect(refineShell(python(body), new Set())[0]).toMatchObject({ path: "pkg/a.ts", added: 2, removed: 2 });
});

test("replacements that are computed, never written, or in a script that crashed are left alone", () => {
  const good = "s=open('a.ts').read()\ns=s.replace('a','b')\nopen('a.ts','w').write(s)";
  expect(kinds(good)).toEqual(["edit", "shell"]);
  expect(kinds(good, ["Traceback (most recent call last):"])).toEqual(["shell"]);
  expect(kinds(good.replace("'b'", "f'{x}'"))).toEqual(["shell"]);
  expect(kinds("s=open('a.ts').read()\nprint(s.replace('a','b'))")).toEqual(["shell"]);
});
