#!/usr/bin/env node
import { main } from "../dist/index.js";

// A reader that stops early, such as `head`, is not an error.
process.stdout.on("error", (error) => process.exit(error.code === "EPIPE" ? 0 : 1));
process.exitCode = await main(process.argv.slice(2));
