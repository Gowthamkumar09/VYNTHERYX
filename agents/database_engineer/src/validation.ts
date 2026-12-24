/**
 * Validation utilities for the Database Engineer agent.
 * Ensures that incoming SQL queries conform to a safe subset and do not contain
 * obvious injection vectors.
 */

/**
 * List of disallowed substrings that are commonly used in SQL injection attacks.
 * The check is case‑insensitive.
 */
const DISALLOWED_PATTERNS: RegExp[] = [
  /;\s*$/i, // trailing semicolon
  /--/i, // comment start
  /\/\*/i, // block comment start
  /\bUNION\b/i,
  /\bDROP\b/i,
  /\bINSERT\b/i,
  /\bUPDATE\b/i,
  /\bDELETE\b/i,
  /\bEXEC\b/i,
  /\bEXECUTE\b/i,
];

/**
 * Throws an Error if the provided query contains any disallowed pattern.
 *
 * @param query The raw SQL query string supplied by the caller.
 */
export function validateQuery(query: string): void {
  if (typeof query !== "string") {
    throw new Error("Query must be a string");
  }

  const trimmed = query.trim();
  if (trimmed.length === 0) {
    throw new Error("Query cannot be empty");
  }

  for (const pattern of DISALLOWED_PATTERNS) {
    if (pattern.test(trimmed)) {
      throw new Error(`Query contains disallowed pattern: ${pattern}`);
    }
  }
}
