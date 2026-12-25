// Existing loader (or newly created) that reads an agent's manifest.json and validates it.
// This file is used by each agent's entry point (agent.mjs) to obtain a safe manifest.

import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { validateManifest } from "./validateManifest.mjs";

/**
 * Loads and validates the manifest.json located in the same directory as the caller.
 * @returns {object} The parsed and validated manifest object.
 */
export function loadValidatedManifest() {
  // Determine the directory of the caller (the agent's folder).
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  const manifestPath = resolve(__dirname, "manifest.json");
  const raw = readFileSync(manifestPath, "utf-8");
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (e) {
    throw new Error(`Invalid manifest: JSON parsing failed – ${e.message}`);
  }
  // Perform validation.
  validateManifest(manifest);
  return manifest;
}
