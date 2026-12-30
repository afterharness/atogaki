import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Tests run against package sources rather than built output, so a test run
 * never depends on a stale `dist`. Atogaki's own folder is one that is not
 * there, so that it never depends on, or touches, what a developer has in theirs.
 */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@atogaki/schema/browser",
        replacement: fileURLToPath(new URL("./packages/schema/src/browser.ts", import.meta.url)),
      },
      {
        find: "@atogaki/library/reel",
        replacement: fileURLToPath(new URL("./packages/library/src/reel.ts", import.meta.url)),
      },
      {
        find: /^@atogaki\/([a-z-]+)$/,
        replacement: fileURLToPath(new URL("./packages/$1/src/index.ts", import.meta.url)),
      },
    ],
  },
  test: { include: ["packages/*/test/**/*.test.{ts,tsx}"], env: { ATOGAKI_HOME: join(tmpdir(), "atogaki-no-home") } },
});
