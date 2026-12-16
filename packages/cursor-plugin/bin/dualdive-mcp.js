#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const candidates = [
  process.env.DUALDIVE_CORE_CLI,
  join(here, "../../core/dist/mcp/cli.js"),
  "/Users/btc/dualdive/packages/core/dist/mcp/cli.js",
].filter(Boolean);

const cli = candidates.find((p) => existsSync(p));
if (!cli) {
  console.error(
    "DualDive MCP: built core CLI not found. Run: pnpm --filter @dualdive/core build",
  );
  process.exit(1);
}

process.env.DUALDIVE_HOST = process.env.DUALDIVE_HOST ?? "cursor";
await import(pathToFileURL(cli).href);
