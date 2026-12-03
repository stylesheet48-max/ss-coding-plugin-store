import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import cookieParser from 'cookie-parser';
import express from 'express';
import * as rateLimit from 'express-rate-limit';
import moment from 'moment';
import { safeAccountRedirect } from '../../shared/accountRedirect';
import * as paymentMethods from '../../shared/paymentMethods';

let server;
let origin;
let sessions;
let authCodes;
let sequence;
let githubConfigured;
let oauthTokens;
let oauthUsers;
let oauthUserEntity;
let getGitHubUserMock;
const verifier = 'ab'.repeat(32);
const state = 'cd'.repeat(24);
const challenge = crypto.createHash('sha256').update(verifier).digest('hex');

afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('redirects signed-in visitors away from guest pages and keeps app confirmation available', async () => {
  await start();
  const get = (path, token = 'web-session') => fetch(`${origin}${path}`, { headers: { Cookie: `token=${token}` }, redirect: 'manual' });
  for (const path of ['/login', '/REGISTER/', '/register?redirect=/login', '/login?redirect=/register']) {
    const response = await get(path);
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  }
  expect((await get('/register?redirect=%2Fplugins%3Fsort%3Dnew')).headers.get('Location')).toBe('/plugins?sort=new');
  expect(await (await get('/login', '')).text()).toBe('Guest form');
  expect(await (await get('/register', 'expired-token')).text()).toBe('Guest form');
  const context = `redirect=app&src=android&state=${state}&challenge=${challenge}`;
  expect((await get(`/register?${context}`)).headers.get('Location')).toBe(`/login?${context}`);
  expect((await get(`/login/?${context}`)).headers.get('Location')).toBe(`/login?${context}`);
  expect(await (await get(`/login?${context}`)).text()).toBe('App confirmation');
});

it('disables email/password login and registration while enforcing GitHub-only auth', async () => {
  await start();
  sessions.set(99, { id: 99, user_id: 7, type: 'app', token: 'app-session' });
  for (const path of ['/api/login', '/api/user']) {
    for (const token of ['web-session', 'app-session']) {
      const response = await fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `token=${token}` },
        body: '{}',
      });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'You are already signed in.' });
    }
    const guest = await fetch(`${origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(guest.status).toBe(410);
  }
  expect(sessions.size).toBe(1);
  expect(oauthUserEntity.insert).not.toHaveBeenCalled();

  const googleStart = await fetch(`${origin}/oauth/google`, { redirect: 'manual' });
  expect(googleStart.status).toBe(302);
  expect(new URL(googleStart.headers.get('Location'), origin).searchParams.get('error')).toContain('Only GitHub authentication');

  const appleStart = await fetch(`${origin}/oauth/apple`, { redirect: 'manual' });
  expect(appleStart.status).toBe(302);
  expect(new URL(appleStart.headers.get('Location'), origin).searchParams.get('error')).toContain('Only GitHub authentication');
});

it('returns a clear configuration error instead of simulating login when GitHub OAuth is unconfigured', async () => {
  await start();
  githubConfigured = false;
  vi.stubEnv('NODE_ENV', 'development');

  const statusRes = await fetch(`${origin}/oauth/status`);
  expect(await statusRes.json()).toEqual({ github: false });

  const startRes = await fetch(`${origin}/oauth/github?redirect=%2Fpublish`, { redirect: 'manual' });
  expect(startRes.status).toBe(302);
  const location = new URL(startRes.headers.get('Location'), origin);
  expect(location.pathname).toBe('/login');
  expect(location.searchParams.get('redirect')).toBe('/publish');
  expect(location.searchParams.get('error')).toContain('GITHUB_CLIENT_ID');
  expect(startRes.headers.get('Set-Cookie')).toBeNull();
});

it('prevents OAuth sign-in from replacing an active session', async () => {
  await start();
  const response = await fetch(`${origin}/oauth/github`, { headers: { Cookie: 'token=web-session' }, redirect: 'manual' });
  expect(response.status).toBe(303);
  expect(response.headers.get('Location')).toBe('/');

  const callback = await fetch(`${origin}/oauth/github/callback?state=fixture-state&code=fixture-code`, {
    headers: { Cookie: 'token=web-session; oauth_state=fixture-state; oauth_redirect=%2Fplugins' },
    redirect: 'manual',
  });
  expect(callback.status).toBe(302);
  expect(callback.headers.get('Location')).toBe('/plugins');
  expect(callback.headers.get('Set-Cookie')).not.toContain('token=fixture-session');
});

it('issues and exchanges one-time PKCE app auth codes without exposing or replacing web sessions', async () => {
  await start();
  const body = { state, challenge, appVersionCode: '1011' };
  expect((await post('/app-auth-code', body, false)).status).toBe(401);
  expect((await post('/app-auth-code', { state: 'bad', challenge })).status).toBe(400);
  expect((await post('/app-auth-code', { state, challenge: 'bad' })).status).toBe(400);

  for (let round = 0; round < 2; round++) {
    const issued = await post('/app-auth-code', body);
    expect(issued.status).toBe(200);
    const { code } = await issued.json();
    expect(code).toMatch(/^[a-f0-9]{64}$/);
    const row = [...authCodes.values()].at(-1);
    expect(row).toMatchObject({ user_id: 7, code, state, challenge, used: 0, app_version_code: 1011 });

    expect((await post('/app-token/exchange', { state, verifier: 'ff'.repeat(32), code }, false)).status).toBe(400);
    expect(row.used).toBe(0);

    const exchanged = await post('/app-token/exchange', { state, verifier, code }, false);
    expect(exchanged.status).toBe(200);
    const { token } = await exchanged.json();
    expect((await accountRequest('GET', token)).status).toBe(200);
    const replay = await post('/app-token/exchange', { state, verifier, code }, false);
    expect(replay.status).toBe(400);
    expect((await accountRequest('DELETE', token)).status).toBe(200);
    expect((await accountRequest('GET', token)).status).toBe(401);
    expect((await accountRequest('GET', 'web-session')).status).toBe(200);
  }
});

it('rejects off-site OAuth return URLs while preserving local paths and app sign-in', async () => {
  await start();
  for (const redirect of ['https://example.com', '//example.com', '/\\example.com', '/\n/example.com']) {
    const response = await fetch(`${origin}/oauth/github?redirect=${encodeURIComponent(redirect)}`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.getSetCookie()).toContainEqual(expect.stringMatching(/^oauth_redirect=;.*Expires=Thu, 01 Jan 1970/));
  }
  for (const redirect of ['/', '/profile/edit', 'app']) {
    const response = await fetch(`${origin}/oauth/github?redirect=${encodeURIComponent(redirect)}`, { redirect: 'manual' });
    expect(response.headers.get('Set-Cookie')).toContain('oauth_redirect=');
  }
});

it('creates a new user or signs in an existing user through GitHub and preserves redirects', async () => {
  await start();
  getGitHubUserMock.mockResolvedValueOnce({
    id: 'gh-new-100',
    name: 'New Dev',
    email: 'newdev@example.com',
    github: 'newdev',
    avatar_url: 'https://avatars.example/newdev.png',
  });
  const started = await fetch(`${origin}/oauth/github?redirect=${encodeURIComponent('/publish')}`, { redirect: 'manual' });
  expect(started.status).toBe(302);
  expect(started.headers.get('Location')).toBe('https://identity.example.com/github');

  const completed = await fetch(`${origin}/oauth/github/callback?state=fixture-state&code=fixture-code`, {
    headers: { Cookie: 'oauth_state=fixture-state; oauth_redirect=%2Fpublish' },
    redirect: 'manual',
  });
  expect(completed.status).toBe(302);
  expect(completed.headers.get('Location')).toBe('/publish');
  expect(completed.headers.get('Set-Cookie')).toContain('token=fixture-session');
  expect(oauthUsers.find((u) => u.github_id === 'gh-new-100')).toMatchObject({
    name: 'New Dev',
    email: 'newdev@example.com',
    github: 'newdev',
    primary_auth: 'github',
  });
});

it('keeps the app request through GitHub selection, successful login, exchange failures, and cancellation', async () => {
  await start();
  const loginUrl = `/login?redirect=app&src=android&androidPackage=com.stylesheet.sscoding&authFlow=app-code&state=${state}&challenge=${challenge}&appVersionCode=1011`;
  const started = await fetch(`${origin}/oauth/github?redirect=${encodeURIComponent(loginUrl)}`, { redirect: 'manual' });
  expect(new URL(started.headers.get('Location')).searchParams.get('prompt')).toBe('select_account');

  const headers = { Cookie: `oauth_state=fixture-state; oauth_redirect=${encodeURIComponent(loginUrl)}` };
  const completed = await fetch(`${origin}/oauth/github/callback?state=fixture-state&code=fixture-code`, { headers, redirect: 'manual' });
  expect(completed.headers.get('Location')).toBe(loginUrl);
  expect(completed.headers.get('Set-Cookie')).toContain('token=fixture-session');

  oauthTokens.github.mockClear();
  const cancelled = await fetch(`${origin}/oauth/github/callback?state=fixture-state&error=access_denied`, { headers, redirect: 'manual' });
  const returned = new URL(cancelled.headers.get('Location'), origin);
  expect(returned.pathname).toBe('/login');
  expect(returned.searchParams.get('error')).toContain('cancelled');
  expect(oauthTokens.github).not.toHaveBeenCalled();

  vi.spyOn(console, 'error').mockImplementation(() => {});
  oauthTokens.github.mockRejectedValueOnce(new Error('Provider unavailable'));
  const failed = await fetch(`${origin}/oauth/github/callback?state=fixture-state&code=fixture-code`, { headers, redirect: 'manual' });
  const failLoc = new URL(failed.headers.get('Location'), origin);
  expect(failLoc.searchParams.get('error')).toContain('Please try again');
  expect(failLoc.searchParams.get('challenge')).toBe(challenge);

  const badState = await fetch(`${origin}/oauth/github/callback?state=wrong-state&code=fixture-code`, {
    headers: { Cookie: 'oauth_state=fixture-state; oauth_redirect=https%3A%2F%2Fexample.com' },
    redirect: 'manual',
  });
  expect(badState.headers.get('Location')).toMatch(/^\/login\?error=/);
});

it('throttles GitHub callbacks before provider exchange and preserves safe return paths', async () => {
  await start();
  const callback = (cookies) =>
    fetch(`${origin}/oauth/github/callback?state=fixture-state&code=fixture-code`, {
      headers: { Cookie: cookies },
      redirect: 'manual',
    });

  for (let attempt = 0; attempt < 119; attempt++) {
    const response = await callback(`oauth_state=wrong-${attempt}; token=forged-${attempt}`);
    expect(response.status).toBe(302);
  }
  expect(oauthTokens.github).not.toHaveBeenCalled();

  const valid = await callback('oauth_state=fixture-state');
  expect(valid.headers.get('Set-Cookie')).toContain('token=fixture-session');
  expect(oauthTokens.github).toHaveBeenCalledOnce();

  const limited = await callback('oauth_state=fixture-state; oauth_redirect=%2Fplugins');
  expect(limited.status).toBe(303);
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
  expect(limited.headers.get('Cache-Control')).toBe('no-store');
  const target = new URL(limited.headers.get('Location'), origin);
  expect(target.searchParams.get('error')).toContain('Too many sign-in attempts');
  target.searchParams.delete('error');
  expect(`${target.pathname}${target.search}`).toBe('/login?redirect=%2Fplugins');
});

async function start() {
  sessions = new Map();
  authCodes = new Map();
  sequence = 0;
  githubConfigured = true;
  oauthTokens = { github: vi.fn(async () => 'fixture-token') };
  getGitHubUserMock = vi.fn(async () => ({ id: 'fixture-user', email: 'existing@example.com', name: 'Existing Dev', github: 'fixture-dev' }));
  const login = entity(sessions, ['ID', 'TYPE', 'TOKEN', 'USER_ID', 'EXPIRED_AT']);
  const codes = entity(authCodes, ['ID', 'USER_ID', 'CODE', 'STATE', 'CHALLENGE', 'USED', 'APP_VERSION_CODE', 'EXPIRED_AT']);
  codes.markUsed = (id) => {
    const row = authCodes.get(id);
    if (!row || row.used) return false;
    row.used = 1;
    return true;
  };
  codes.cleanupStaleRows = () => {};
  const webUsers = { 'web-session': 7, 'other-web-session': 8 };
  oauthUsers = [
    { id: 7, name: 'Website User', email: 'web@example.com', primary_auth: 'github', role: 'user' },
    { id: 8, name: 'Existing Dev', email: 'existing@example.com', github_id: 'fixture-user', github: 'fixture-dev', primary_auth: 'github' },
  ];
  oauthUserEntity = {
    ...Object.fromEntries(['ID', 'EMAIL', 'NAME', 'ROLE', 'PASSWORD', 'PRIMARY_AUTH', 'GITHUB_ID', 'GITHUB', 'AVATAR_URL', 'X', 'WEBSITE'].map((k) => [k, k.toLowerCase()])),
    for() {
      return this;
    },
    get: vi.fn(async (where) => oauthUsers.filter((row) => matches(row, where)).map((row) => ({ ...row }))),
    update: vi.fn(async (entries, where) => {
      const values = Array.isArray(entries[0]) ? entries : [entries];
      for (const row of oauthUsers.filter((row) => matches(row, where))) Object.assign(row, Object.fromEntries(values));
    }),
    insert: vi.fn(async (...entries) => oauthUsers.push({ id: 9 + oauthUsers.length, ...Object.fromEntries(entries) })),
  };
  const helpers = {
    getLoginSession: async (req) => (webUsers[req.cookies?.token] ? { user_id: webUsers[req.cookies.token], type: 'web' } : null),
    getWebLoggedInUser: async (req) => {
      if (req.user) return req.user;
      const row = oauthUsers.find((row) => row.id === webUsers[req.cookies?.token]);
      if (!row) return null;
      req.user = { ...row };
      return req.user;
    },
    getLoggedInUser: async (req) => {
      if (webUsers[req.cookies?.token]) return { id: webUsers[req.cookies.token], authType: 'web' };
      const session = [...sessions.values()].find((row) => row.token === req.cookies?.token);
      return session ? { id: session.user_id, authType: session.type } : null;
    },
  };
  const limits = load(
    '../../server/lib/rateLimits.js',
    {
      'express-rate-limit': rateLimit,
      './pluginBadge': { renderBadge: () => '<svg/>' },
      './helpers': helpers,
      './apiKeyAuth': { getApiKeyAuth: async () => null },
    },
    { process: { env: {} } },
  );
  const dependencies = {
    express,
    moment,
    'node:crypto': crypto,
    '../password': {},
    '../lib/helpers': helpers,
    '../lib/guestOnly': load('../../server/lib/guestOnly.js', {
      './helpers': helpers,
      '../../shared/accountRedirect': { safeAccountRedirect },
    }),
    '../lib/appleOAuth': {},
    '../entities/login': login,
    '../entities/user': oauthUserEntity,
    '../entities/appAuthCode': codes,
    '../lib/rateLimits': limits,
    '../lib/emailCode': {},
    '../lib/calcEarnings': {},
    '../lib/earningsReview': {},
    '../../shared/paymentMethods': paymentMethods,
    '../lib/developerDashboard': {},
    '../../constants.mjs': {},
  };
  const router = load('../../server/apis/user.js', dependencies);
  const account = load('../../server/apis/login.js', dependencies);
  const oauth = load('../../server/apis/oauth.js', {
    ...dependencies,
    '../../shared/accountRedirect': { safeAccountRedirect },
    '../lib/oauth': {
      generateState: () => 'fixture-state',
      isGitHubConfigured: () => githubConfigured,
      getGitHubAuthURL: () => 'https://identity.example.com/github',
      getGitHubToken: oauthTokens.github,
      getGitHubUser: getGitHubUserMock,
      issueTokenAndLogin: async (_id, res) => res.cookie('token', 'fixture-session'),
      generateRandomPassword: () => 'random-hashed-password',
    },
  });
  const app = express();
  app.use(express.json(), cookieParser());
  app.get(['/login', '/register'], dependencies['../lib/guestOnly'].redirectSignedIn, (req, res) => {
    res.send(req.query.redirect === 'app' ? 'App confirmation' : 'Guest form');
  });
  app.use('/api/user', router);
  app.use('/api/login', account);
  app.use('/oauth', oauth);
  server = await new Promise((resolve, reject) => {
    const listening = app.listen(0, '127.0.0.1', (error) => (error ? reject(error) : resolve(listening)));
  });
  origin = `http://127.0.0.1:${server.address().port}`;
}

function load(path, dependencies, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
    module,
    Buffer,
    console,
    Date,
    URL,
    process,
    ...globals,
    require(name) {
      if (name in dependencies) return dependencies[name];
      if (name.startsWith('../entities/')) return {};
      throw new Error(`Unmocked dependency: ${name}`);
    },
  });
  return module.exports;
}

function entity(rows, columns) {
  return {
    ...Object.fromEntries(columns.map((column) => [column, column.toLowerCase()])),
    columns: columns.map((column) => column.toLowerCase()),
    for() {
      return this;
    },
    async get(columns, where = columns) {
      return [...rows.values()].filter((row) => where.every(([key, value]) => row[key] === value));
    },
    async insert(...entries) {
      const id = ++sequence;
      rows.set(id, { used: 0, id, ...Object.fromEntries(entries) });
    },
    async update(entries, [, id]) {
      Object.assign(rows.get(id), Object.fromEntries(entries));
    },
    async delete([key, value]) {
      for (const [id, row] of rows) if (row[key] === value) rows.delete(id);
    },
  };
}

function post(path, body, webSession = true) {
  return fetch(`${origin}/api/user${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(webSession ? { Cookie: 'token=web-session' } : {}) },
    body: JSON.stringify(body),
  });
}

function accountRequest(method, token) {
  return fetch(`${origin}/api/login`, { method, headers: { Cookie: `token=${token}` } });
}

function matches(row, where) {
  const conditions = Array.isArray(where[0]) ? where : [where];
  return conditions.every(([key, value, operator]) => {
    if (operator === '!=') return row[key] !== value;
    return value === null ? row[key] == null : row[key] === value;
  });
}
