import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { openDatabase } from '../src/db/connection.js';
import { VyntheryxStore } from '../src/db/repositories.js';
import { SecretVault } from '../src/security/vault.js';

describe('SecretVault & SQLite Persistence', () => {
  it('encrypts and decrypts secrets with AES-256-GCM and rejects tampering', () => {
    const vault = new SecretVault(crypto.randomBytes(32));
    const secret = 'AIzaSyTestSecretKey1234567890';
    const cipher = vault.encrypt(secret);

    assert.notEqual(cipher, secret);
    assert.ok(cipher.startsWith('v1:'));
    assert.equal(vault.decrypt(cipher), secret);
    assert.equal(SecretVault.maskSecret(secret), 'AIza••••7890');

    // Tamper with ciphertext
    const parts = cipher.split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    assert.throws(() => vault.decrypt(parts.join(':')));
  });

  it('bootstraps defaults and stores provider API keys encrypted at rest', () => {
    const db = openDatabase(':memory:');
    const vault = new SecretVault(crypto.randomBytes(32));
    const store = new VyntheryxStore(db, vault);
    const ws = store.bootstrapDefaults();

    assert.equal(ws.name, 'VYNTHERYX Core');
    const agents = store.listAgents(ws.id);
    assert.equal(agents.length, 25);

    const created = store.createProvider({
      name: 'Gemini Test',
      type: 'gemini',
      apiKey: 'AIzaTestPlaintextKey9999',
      defaultModel: 'gemini-4-hydrogen',
      isDefault: true,
    });

    assert.equal(created.hasApiKey, true);
    assert.equal(created.maskedKey, 'AIza••••9999');

    const rawRow = db
      .prepare('SELECT encrypted_api_key FROM provider_configs WHERE id = ?')
      .get(created.id) as { encrypted_api_key: string };
    assert.ok(!rawRow.encrypted_api_key.includes('PlaintextKey'));

    const resolved = store.getProviderSecret(created.id);
    assert.equal(resolved?.apiKey, 'AIzaTestPlaintextKey9999');

    db.close();
  });

  it('cascades ThinkSpace node deletion to connected edges', () => {
    const db = openDatabase(':memory:');
    const vault = new SecretVault(crypto.randomBytes(32));
    const store = new VyntheryxStore(db, vault);
    const ws = store.bootstrapDefaults();
    const ts = store.listThinkSpaces(ws.id)[0];
    const before = store.getThinkSpaceGraph(ts.id)!;
    assert.equal(before.nodes.length, 2);
    assert.equal(before.edges.length, 1);

    store.deleteThinkSpaceNode(before.nodes[0].id);
    const after = store.getThinkSpaceGraph(ts.id)!;
    assert.equal(after.nodes.length, 1);
    assert.equal(after.edges.length, 0);
    db.close();
  });
});
