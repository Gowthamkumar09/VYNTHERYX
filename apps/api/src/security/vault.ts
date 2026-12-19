import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Encrypts and decrypts sensitive provider credentials using AES-256-GCM
 * backed by a local 32-byte master key file (or an explicit key for tests).
 */
export class SecretVault {
  private readonly masterKey: Buffer;

  constructor(keyPathOrBuffer: string | Buffer) {
    if (Buffer.isBuffer(keyPathOrBuffer)) {
      if (keyPathOrBuffer.length !== 32) {
        throw new Error('Master key buffer must be exactly 32 bytes.');
      }
      this.masterKey = keyPathOrBuffer;
      return;
    }

    const dir = path.dirname(keyPathOrBuffer);
    fs.mkdirSync(dir, { recursive: true });

    if (fs.existsSync(keyPathOrBuffer)) {
      const hex = fs.readFileSync(keyPathOrBuffer, 'utf8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length !== 32) {
        throw new Error(`Invalid key file length at ${keyPathOrBuffer}`);
      }
      this.masterKey = buf;
    } else {
      const generated = crypto.randomBytes(32);
      fs.writeFileSync(keyPathOrBuffer, generated.toString('hex'), {
        mode: 0o600,
      });
      this.masterKey = generated;
    }
  }

  encrypt(plaintext: string): string {
    if (!plaintext) return '';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decrypt(payload: string): string {
    if (!payload) return '';
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      throw new Error('Unsupported encrypted secret format.');
    }
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.masterKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString(
      'utf8',
    );
  }

  static maskSecret(secret: string): string | null {
    if (!secret) return null;
    if (secret.length <= 8) return '••••••••';
    return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
  }
}
