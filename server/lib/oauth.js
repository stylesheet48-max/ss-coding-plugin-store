const crypto = require('node:crypto');
const moment = require('moment');
const login = require('../entities/login');
const { encryptPassword } = require('../password');

function normalizeEnv(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function generateState() {
  return crypto.randomBytes(32).toString('hex');
}

function isGitHubConfigured() {
  return Boolean(normalizeEnv(process.env.GITHUB_CLIENT_ID) && normalizeEnv(process.env.GITHUB_CLIENT_SECRET));
}

function resolveGitHubCallbackUrl(origin) {
  const configured = normalizeEnv(process.env.GITHUB_CALLBACK_URL);
  if (configured) return configured;
  if (origin) return `${origin}/oauth/github/callback`;
  return '';
}

function getGitHubAuthURL(state, origin) {
  const params = new URLSearchParams({
    client_id: normalizeEnv(process.env.GITHUB_CLIENT_ID),
    redirect_uri: resolveGitHubCallbackUrl(origin),
    scope: 'read:user user:email',
    state,
  });
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

async function getGitHubToken(code, origin) {
  const payload = {
    client_id: normalizeEnv(process.env.GITHUB_CLIENT_ID),
    client_secret: normalizeEnv(process.env.GITHUB_CLIENT_SECRET),
    code,
  };
  const redirectUri = resolveGitHubCallbackUrl(origin);
  if (redirectUri) payload.redirect_uri = redirectUri;

  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();

  if (data.error || !data.access_token) {
    throw new Error(data.error_description || data.error || 'GitHub did not return an access token.');
  }

  return data.access_token;
}

async function getGitHubUser(accessToken) {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'sscoding-plugin-store',
  };
  const [userResponse, emailsResponse] = await Promise.all([
    fetch('https://api.github.com/user', { headers }),
    fetch('https://api.github.com/user/emails', { headers }),
  ]);

  const userData = await userResponse.json();
  if (!userResponse.ok || !userData?.id) {
    throw new Error('Unable to load your GitHub profile. Please try again.');
  }

  const emailsData = emailsResponse.ok ? await emailsResponse.json().catch(() => []) : [];
  const emails = Array.isArray(emailsData) ? emailsData : [];
  const primaryEmail =
    emails.find((e) => e.primary && e.verified)?.email ||
    emails.find((e) => e.verified)?.email ||
    emails.find((e) => e.primary)?.email ||
    userData.email;

  if (!primaryEmail) {
    throw new Error('No verified email found on your GitHub account. Please verify your primary email on GitHub and try again.');
  }

  return {
    id: String(userData.id),
    name: userData.name || userData.login,
    email: primaryEmail,
    website: userData.blog,
    github: userData.login,
    x: userData.twitter_username,
    avatar_url: userData.avatar_url,
  };
}

const { getSessionCookieOptions } = require('./helpers');

async function issueTokenAndLogin(userId, res, req) {
  const token = crypto.randomBytes(64).toString('hex');
  const expiredAt = moment().add(30, 'day').format('YYYY-MM-DD HH:mm:ss.sss');

  await login.insert([login.USER_ID, userId], [login.TOKEN, token], [login.EXPIRED_AT, expiredAt]);

  res.cookie('token', token, {
    ...getSessionCookieOptions(req),
    maxAge: 1000 * 60 * 60 * 24 * 30,
  });

  return token;
}

function generateRandomPassword() {
  return encryptPassword(crypto.randomBytes(32).toString('hex'));
}

module.exports = {
  generateState,
  isGitHubConfigured,
  resolveGitHubCallbackUrl,
  getGitHubAuthURL,
  getGitHubToken,
  getGitHubUser,
  getSessionCookieOptions,
  issueTokenAndLogin,
  generateRandomPassword,
};
