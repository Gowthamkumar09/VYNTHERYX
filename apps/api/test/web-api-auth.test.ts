import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
// Web client logic under test (type-only shared imports are erased).
import {
  ApiError,
  api,
  clearApiToken,
  getApiToken,
  hasOperatorSession,
  isAuthError,
  request,
  setApiToken,
} from '../../web/src/lib/api.ts';

const realFetch = globalThis.fetch;
const realLocalStorage = (globalThis as Record<string, unknown>).localStorage;

function installStorage() {
  const map = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  return map;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  globalThis.fetch = realFetch;
  (globalThis as Record<string, unknown>).localStorage = realLocalStorage;
});

describe('web api auth handling (deployed UI bootstrap)', () => {
  it('surfaces 401 as an auth error instead of hanging', async () => {
    installStorage();
    globalThis.fetch = (async () =>
      jsonResponse(401, { error: 'Unauthorized' })) as typeof fetch;
    await assert.rejects(api.listWorkspaces(), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal((error as ApiError).status, 401);
      assert.ok(isAuthError(error));
      return true;
    });
  });

  it('exchanges token for httpOnly cookie; never stores it in JS storage', async () => {
    const store = installStorage();
    store.set('vyntheryx_api_token', 'legacy-token');
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, { operator: true, workspaces: [] });
    }) as typeof fetch;
    assert.equal(await setApiToken('  operator-token  '), true);
    assert.equal(getApiToken(), '');
    assert.equal(store.get('vyntheryx_api_token'), undefined, 'legacy token purged');
    assert.equal(calls[0].url, '/api/v1/auth/session');
    assert.equal(calls[0].init?.credentials, 'same-origin');
    assert.ok(hasOperatorSession());
    await api.listWorkspaces();
    const headers = calls[1].init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, undefined, 'no bearer token from JS');
    assert.equal(headers['X-VYNTHERYX-Operator'], '1');
    await clearApiToken();
    assert.equal(hasOperatorSession(), false);
  });

  it('reads provider state from public health without a token', async () => {
    installStorage();
    let seenAuth: string | undefined = 'unset';
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      seenAuth = (init?.headers as Record<string, string>)?.Authorization;
      return jsonResponse(200, {
        status: 'ok',
        service: 'vyntheryx-api',
        version: '1.0.0',
        timestamp: new Date().toISOString(),
        environment: 'production',
        schedulerEnabled: false,
        hasConfiguredProvider: true,
        providerCount: 1,
        toolsCount: 6,
      });
    }) as typeof fetch;
    const health = await api.health();
    assert.equal(health.hasConfiguredProvider, true);
    assert.equal(seenAuth, undefined);
  });

  it('times out instead of loading forever', async () => {
    installStorage();
    globalThis.fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new Error('aborted')),
        );
      })) as typeof fetch;
    await assert.rejects(
      request('/api/v1/workspaces', { timeoutMs: 20 }),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal((error as ApiError).status, 0);
        assert.equal((error as ApiError).code, 'timeout');
        assert.ok(!isAuthError(error));
        return true;
      },
    );
  });

  it('maps network failures to a retryable error', async () => {
    installStorage();
    globalThis.fetch = (async () => {
      throw new Error('Failed to fetch');
    }) as typeof fetch;
    await assert.rejects(api.listProviders(), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal((error as ApiError).status, 0);
      assert.equal((error as ApiError).code, 'network');
      return true;
    });
  });
});
