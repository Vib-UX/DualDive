#!/usr/bin/env node
import { runDualdiveMcp } from "./server.js";
import type { HostKind } from "../types.js";

const host = (process.env.DUALDIVE_HOST ?? "cursor") as HostKind;
const displayName = process.env.DUALDIVE_DISPLAY_NAME;
const relayUrl = process.env.DUALDIVE_RELAY_URL;

runDualdiveMcp({ host, displayName, relayUrl }).catch((err) => {
  console.error(err);
  process.exit(1);
});
