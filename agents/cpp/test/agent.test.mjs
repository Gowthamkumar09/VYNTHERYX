import { describe, it, expect, vi } from 'vitest';
import CppEngineer from '../engineer';

// Mock the child_process module used by CppEngineer for compilation
vi.mock('child_process', () => {
  return {
    exec: (cmd, callback) => {
      // Simulate a compiler not found error
      const error = new Error('compiler not found');
      callback(error, null, null);
    }
  };
});

describe('CppEngineer error handling', () => {
  it('should report an error when the compiler toolchain is missing', async () => {
    const engineer = new CppEngineer();
    // The compile method is expected to handle the exec error and return a result object
    const result = await engineer.compile('int main() { return 0; }');
    // Verify the agent reports failure and includes the underlying error message
    expect(result.success).toBe(false);
    expect(result.error).toContain('compiler not found');
  });

  it('should reject the promise when exec throws synchronously', async () => {
    // Override the mock to throw synchronously instead of using a callback
    vi.doMock('child_process', () => {
      return {
        exec: () => {
          throw new Error('synchronous exec failure');
        }
      };
    }, { importMock: true });

    const { default: CppEngineerSync } = await import('../engineer');
    const engineer = new CppEngineerSync();
    await expect(engineer.compile('int main() { return 0; }')).rejects.toThrow(
      'synchronous exec failure'
    );
  });
});
