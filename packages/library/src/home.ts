import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Ekonte's own folder; `EKONTE_HOME` moves it. Every program that works with
 * the library asks here, so that all of them look at the same one.
 */
export const home = () => process.env.EKONTE_HOME ?? join(homedir(), ".ekonte");
