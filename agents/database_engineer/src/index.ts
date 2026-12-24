import { validateQuery } from "./validation";

/**
 * Represents a database task that the agent can execute.
 */
export interface DatabaseTask {
  /** The raw SQL query string */
  query: string;
  /** Optional parameters for prepared statements */
  params?: unknown[];
}

/**
 * Mock implementation of a database execution routine.
 * In a real system this would forward the query to a DB driver.
 * For the purpose of this repository we simply return the query
 * after successful validation.
 */
export async function processDatabaseTask(task: DatabaseTask): Promise<{ status: string; query: string; params?: unknown[] }> {
  // Enforce strict validation before any execution logic.
  validateQuery(task.query);

  // Simulated execution – in production this would be a DB call.
  return {
    status: "ok",
    query: task.query,
    params: task.params,
  };
}

export default {
  processDatabaseTask,
  validateQuery,
};
