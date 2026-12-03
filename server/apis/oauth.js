const { Router } = require('express');
const { safeAccountRedirect } = require('../../shared/accountRedirect');
const user = require('../entities/user');
const { getLoggedInUser } = require('../lib/helpers');
const { redirectSignedIn } = require('../lib/guestOnly');
const { createOAuthCallbackLimiter } = require('../lib/rateLimits');
const {
  getGitHubAuthURL,
  getGitHubToken,
  getGitHubUser,
  generateState,
  issueTokenAndLogin,
  generateRandomPassword,
  isGitHubConfigured,
} = require('../lib/oauth');

const route = Router();

function envVar(key) {
  return typeof process !== 'undefined' && process.env ? process.env[key] : undefined;
}

function validatedRedirect(url) {
  if (url === 'app') return '/login?redirect=app';
  return safeAccountRedirect(url) || null;
}

function isSecureCookieRequest(req) {
  if (!req) return true;
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') return true;
  return envVar('NODE_ENV') === 'production' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(req.hostname || '');
}

function requestOrigin(req) {
  const host = req.get?.('host');
  if (!host) return undefined;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  return `${proto}://${host}`;
}

function unconfiguredGitHubMessage() {
  if (envVar('NODE_ENV') === 'development') {
    return 'GitHub OAuth credentials are not configured. Set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_CALLBACK_URL on the server.';
  }
  return 'GitHub sign-in is currently unavailable because OAuth credentials are not configured.';
}

const oauthCallbackLimiter = createOAuthCallbackLimiter((req, res) => {
  const message = 'Too many sign-in attempts. Please try again later.';
  const destination = loginErrorRedirect(req.cookies.oauth_redirect, message);
  const cookieClearOpts = { path: '/', httpOnly: true, sameSite: 'lax', secure: isSecureCookieRequest(req) };
  for (const name of ['oauth_state', 'oauth_intent', 'oauth_redirect']) res.clearCookie(name, cookieClearOpts);
  res.set('Cache-Control', 'no-store');
  res.redirect(303, destination);
});

route.get('/status', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const configured = isGitHubConfigured ? isGitHubConfigured() : Boolean(envVar('GITHUB_CLIENT_ID') && envVar('GITHUB_CLIENT_SECRET'));
  res.json({ github: configured });
});

route.get('/github', (req, res, next) => {
  if (req.query.intent === 'link') return next();
  return redirectSignedIn(req, res, next);
});

route.get('/github', (req, res) => {
  const redirect = validatedRedirect(req.query.redirect);
  const configured = isGitHubConfigured ? isGitHubConfigured() : Boolean(envVar('GITHUB_CLIENT_ID') && envVar('GITHUB_CLIENT_SECRET'));

  if (!configured) {
    return res.redirect(302, loginErrorRedirect(redirect, unconfiguredGitHubMessage()));
  }

  const cookieOpts = {
    path: '/',
    maxAge: 10 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureCookieRequest(req),
  };
  const clearOpts = { path: '/', httpOnly: true, sameSite: 'lax', secure: cookieOpts.secure };

  for (const name of ['oauth_intent', 'oauth_redirect']) res.clearCookie(name, clearOpts);

  if (redirect) {
    res.cookie('oauth_redirect', redirect, cookieOpts);
  }

  const state = generateState();
  res.cookie('oauth_state', state, cookieOpts);

  res.redirect(withAccountSelection(getGitHubAuthURL(state, requestOrigin(req)), redirect));
});

route.get('/github/callback', oauthCallbackLimiter, async (req, res) => {
  const oauthRedirect = req.cookies.oauth_redirect;
  const clearOpts = { path: '/', httpOnly: true, sameSite: 'lax', secure: isSecureCookieRequest(req) };
  try {
    const { code, state } = req.query;

    if (!state || state !== req.cookies.oauth_state) {
      res.clearCookie('oauth_state', clearOpts);
      return res.redirect(loginErrorRedirect(oauthRedirect, 'Invalid OAuth state parameter. Please try signing in again.'));
    }

    res.clearCookie('oauth_state', clearOpts);
    res.clearCookie('oauth_intent', clearOpts);
    res.clearCookie('oauth_redirect', clearOpts);

    if (req.query.error) {
      return res.redirect(loginErrorRedirect(oauthRedirect, 'Sign-in was cancelled. Please try again.'));
    }

    if (!code) {
      return res.redirect(loginErrorRedirect(oauthRedirect, 'Missing authorization code from GitHub.'));
    }

    const accessToken = await getGitHubToken(code, requestOrigin(req));
    const ghUser = await getGitHubUser(accessToken);
    await handleGitHubLogin(ghUser, req, res, oauthRedirect);
  } catch (error) {
    console.error('GitHub OAuth error:', error);
    res.redirect(loginErrorRedirect(oauthRedirect, 'Unable to sign in with GitHub. Please try again.'));
  }
});

// Disabled legacy providers: SS Coding enforces GitHub-only authentication.
route.all(['/google', '/google/callback', '/apple', '/apple/callback', '/apple/complete'], (req, res) => {
  const redirect = validatedRedirect(req.query.redirect);
  if (req.method === 'GET' && !req.path.endsWith('/callback') && !req.path.endsWith('/complete')) {
    return res.redirect(302, loginErrorRedirect(redirect, 'Only GitHub authentication is supported on SS Coding Plugin Store.'));
  }
  return res.status(410).json({ error: 'Only GitHub authentication is supported on SS Coding Plugin Store.' });
});

async function handleGitHubLogin(ghUser, req, res, redirect) {
  if (await getLoggedInUser(req)) {
    return res.redirect(validatedRedirect(redirect) || '/');
  }

  let userRow;
  const existingById = await user.for('internal').get([user.GITHUB_ID, ghUser.id]);

  if (existingById.length) {
    userRow = existingById[0];
    const profileSync = [];
    if (ghUser.avatar_url && ghUser.avatar_url !== userRow.avatar_url) profileSync.push([user.AVATAR_URL, ghUser.avatar_url]);
    if (ghUser.github && ghUser.github !== userRow.github) profileSync.push([user.GITHUB, ghUser.github]);
    if (profileSync.length) await user.update(profileSync, [user.ID, userRow.id]);
  } else {
    const existingByEmail = ghUser.email ? await user.for('internal').get([user.EMAIL, ghUser.email]) : [];
    if (existingByEmail.length) {
      return res.redirect(
        loginErrorRedirect(redirect, 'An account with this email already exists without a GitHub link. Contact support if you need assistance.'),
      );
    }

    const insertCols = [
      [user.GITHUB_ID, ghUser.id],
      [user.NAME, ghUser.name],
      [user.EMAIL, ghUser.email],
      [user.PRIMARY_AUTH, 'github'],
      [user.PASSWORD, generateRandomPassword()],
    ];

    if (ghUser.github) insertCols.push([user.GITHUB, ghUser.github]);
    if (ghUser.avatar_url) insertCols.push([user.AVATAR_URL, ghUser.avatar_url]);
    if (ghUser.x) insertCols.push([user.X, ghUser.x]);
    if (ghUser.website) insertCols.push([user.WEBSITE, ghUser.website]);

    await user.insert(...insertCols);
    const [created] = await user.for('internal').get([user.GITHUB_ID, ghUser.id]);
    userRow = created;
  }

  await issueTokenAndLogin(userRow.id, res, req);
  res.redirect(validatedRedirect(redirect) || '/');
}

function withAccountSelection(authUrl, redirect) {
  if (!authUrl) return authUrl;
  const normalizedRedirect = typeof redirect === 'string' ? redirect.trim() : '';
  const isAppLogin =
    normalizedRedirect === 'app' || normalizedRedirect.startsWith('/login?redirect=app');
  if (!isAppLogin) {
    return authUrl;
  }

  try {
    const parsed = new URL(authUrl);
    parsed.searchParams.set('prompt', 'select_account');
    return parsed.toString();
  } catch {
    const separator = authUrl.includes('?') ? '&' : '?';
    return `${authUrl}${separator}prompt=select_account`;
  }
}

function loginErrorRedirect(redirect, message) {
  const destination = validatedRedirect(redirect);
  const target = new URL(destination || '/login', 'https://sscoding.local');
  const url = target.pathname === '/login' ? target : new URL('/login', target.origin);
  if (destination && target.pathname !== '/login') url.searchParams.set('redirect', destination);
  url.searchParams.set('error', message);
  return `${url.pathname}${url.search}`;
}

module.exports = route;
