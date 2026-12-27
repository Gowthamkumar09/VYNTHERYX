// Example agent entry point – now validates its manifest on load.
import { loadValidatedManifest } from "../_shared/loader.mjs";

// Load and validate the manifest; will throw if invalid.
const manifest = loadValidatedManifest(new URL('.', import.meta.url));

// Export the manifest (or other agent-specific exports) as needed.
export { manifest };

// Rest of the agent implementation would follow here.
