// Simple manifest validator that checks required properties against the schema.
// This implementation avoids external dependencies for speed and reliability.

/**
 * Validates a manifest object against the minimal required schema.
 * Throws an Error with a descriptive message if validation fails.
 * @param {object} manifest - The manifest JSON object to validate.
 */
export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("Invalid manifest: manifest must be an object");
  }

  const required = ["name", "version"];
  for (const prop of required) {
    if (!(prop in manifest)) {
      throw new Error(`Invalid manifest: missing required property '${prop}'`);
    }
    if (typeof manifest[prop] !== "string") {
      throw new Error(`Invalid manifest: property '${prop}' must be a string`);
    }
  }

  // Additional optional checks can be added here if needed.
}
