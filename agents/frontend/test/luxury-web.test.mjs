import test from 'node:test';
import assert from 'node:assert';
import { App } from '../../../apps/web/src/App.tsx';

test('App component definition exists and is a function', () => {
  assert.strictEqual(typeof App, 'function');
});
