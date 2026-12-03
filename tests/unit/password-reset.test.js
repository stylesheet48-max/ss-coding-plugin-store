import fs from 'node:fs';
import vm from 'node:vm';
import express, { Router } from 'express';

let server;
let base;

beforeEach(async () => {
  const noopEntity = {
    ID: 'id',
    EMAIL: 'email',
    PASSWORD: 'password',
    USER_ID: 'user_id',
    get: async () => [],
    update: async () => {},
    delete: async () => {},
  };

  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(new URL('../../server/apis/password.js', import.meta.url), 'utf8'), {
    module,
    console: { error: () => {} },
    require: (name) =>
      ({
        express: { Router },
        '../entities/user': noopEntity,
        '../entities/login': noopEntity,
        '../entities/appAuthCode': noopEntity,
        '../lib/emailCode': { consumeEmailCode: () => false },
        '../lib/helpers': { getWebLoggedInUser: async () => null },
        '../lib/rateLimits': { emailCodeCheckLimiter: (_req, _res, next) => next() },
        '../password': {
          comparePassword: () => false,
          encryptPassword: (p) => `hash:${p}`,
          isValidPassword: (p) => typeof p === 'string' && p.length >= 8,
        },
      })[name],
  });

  const app = express();
  app.use(express.json());
  app.use('/api/password', module.exports);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api/password`;
});

afterEach(() => server?.close());

it('returns HTTP 410 Gone because password login and resets are disabled in GitHub-only mode', async () => {
  for (const [method, path] of [
    ['PUT', '/reset'],
    ['PUT', '/'],
  ]) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', connection: 'close' },
      body: JSON.stringify({ email: 'dev@example.com', otp: '123456', password: 'new-password' }),
    });
    const body = await res.json();
    expect(res.status).toBe(410);
    expect(body.error).toMatch(/GitHub/i);
  }
});
