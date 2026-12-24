import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { processDatabaseTask } from "../src/index.js";

/**
 * Helper to run a task and capture thrown errors.
 */
async function runTask(task) {
  try {
    const result = await processDatabaseTask(task);
    return { result };
  } catch (err) {
    return { error: err };
  }
}

describe("Database Engineer input validation", () => {
  it("accepts a well‑formed SELECT query", async () => {
    const { result, error } = await runTask({ query: "SELECT * FROM users WHERE id = ?", params: [1] });
    assert.equal(error, undefined, "No error should be thrown for a safe query");
    assert.equal(result.status, "ok");
    assert.equal(result.query, "SELECT * FROM users WHERE id = ?");
  });

  it("rejects a query with a trailing semicolon", async () => {
    const { error } = await runTask({ query: "SELECT * FROM users;" });
    assert.ok(error instanceof Error, "An error should be thrown for disallowed pattern");
    assert.match(error.message, /semicolon/i);
  });

  it("rejects a query containing a comment", async () => {
    const { error } = await runTask({ query: "SELECT * FROM users -- malicious" });
    assert.ok(error instanceof Error);
    assert.match(error.message, /--/);
  });

  it("rejects a query with UNION keyword", async () => {
    const { error } = await runTask({ query: "SELECT name FROM users UNION SELECT password FROM admins" });
    assert.ok(error instanceof Error);
    assert.match(error.message, /UNION/i);
  });
});
