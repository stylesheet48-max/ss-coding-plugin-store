const { Router } = require('express');
const moment = require('moment');
const crypto = require('node:crypto');
const { comparePassword } = require('../password');
const login = require('../entities/login');
const user = require('../entities/user');
const { getLoggedInUser, getToken, getSessionCookieOptions } = require('../lib/helpers');
const { loginLimiter } = require('../lib/rateLimits');
const { rejectSignedIn } = require('../lib/guestOnly');

const route = Router();

route.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const loggedInUser = await getLoggedInUser(req);

    if (!loggedInUser) {
      res.status(401).send({ error: 'Not logged in.' });
      return;
    }

    res.send(loggedInUser);
  } catch (error) {
    res.status(500).send(error.message);
  }
});

route.post('/', loginLimiter, rejectSignedIn, async (_req, res) => {
  res.status(410).send({ error: 'Email and password login is disabled. Continue with GitHub to sign in.' });
});

route.delete('/', async (req, res) => {
  const token = typeof getToken === 'function' ? getToken(req) : req.cookies?.token;
  const cookieOpts =
    typeof getSessionCookieOptions === 'function'
      ? getSessionCookieOptions(req)
      : { path: '/', httpOnly: true, sameSite: 'lax' };

  if (!token) {
    res.clearCookie('token', cookieOpts);
    res.status(400).send({ error: 'Not logged in.' });
    return;
  }

  try {
    await login.delete([login.TOKEN, token]);
    res.clearCookie('token', cookieOpts);
    res.send({ message: 'Logged out' });
  } catch (error) {
    res.status(500).send(error.message);
  }
});

module.exports = route;
