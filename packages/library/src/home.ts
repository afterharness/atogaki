import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Atogaki's own folder; `ATOGAKI_HOME` moves it. Every program that works with
 * the library asks here, so that all of them look at the same one.
 */
export const home = () => process.env.ATOGAKI_HOME ?? join(homedir(), ".atogaki");
