import express from 'express';
import request from 'supertest';
import tokenValidator from '../src/middleware/tokenValidator.js';

// Helper to create a minimal app with the middleware and a dummy handler
function createApp() {
  const app = express();
  app.use(express.json());
  app.use(tokenValidator);
  app.post('/test', (req, res) => {
    // If we reach here, token was accepted
    res.status(200).json({ ok: true });
  });
  return app;
}

// Helper to generate a simple unsigned JWT with a given exp claim (seconds since epoch)
function generateJwt(exp) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url');
  const signature = '';
  return `${header}.${payload}.${signature}`;
}

describe('GitHub token validation middleware', () => {
  test('accepts a valid JWT with future expiration', async () => {
    const future = Math.floor(Date.now() / 1000) + 3600; // +1 hour
    const token = generateJwt(future);
    const app = createApp();
    await request(app)
      .post('/test')
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(200)
      .expect(res => {
        if (!res.body.ok) throw new Error('Expected ok response');
      });
  });

  test('rejects request with missing Authorization header', async () => {
    const app = createApp();
    await request(app)
      .post('/test')
      .send({})
      .expect(400)
      .expect(res => {
        if (!res.body.error) throw new Error('Expected error message');
      });
  });

  test('rejects malformed token', async () => {
    const app = createApp();
    await request(app)
      .post('/test')
      .set('Authorization', 'Bearer not-a-valid-token')
      .send({})
      .expect(400)
      .expect(res => {
        if (!res.body.error) throw new Error('Expected error message');
      });
  });

  test('rejects expired JWT token', async () => {
    const past = Math.floor(Date.now() / 1000) - 3600; // -1 hour
    const token = generateJwt(past);
    const app = createApp();
    await request(app)
      .post('/test')
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(400)
      .expect(res => {
        if (!res.body.error) throw new Error('Expected error message');
      });
  });
});
