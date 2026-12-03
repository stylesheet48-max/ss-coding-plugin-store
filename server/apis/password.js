const { Router } = require('express');
const User = require('../entities/user');
const login = require('../entities/login');
const AppAuthCode = require('../entities/appAuthCode');
const { consumeEmailCode } = require('../lib/emailCode');
const { getWebLoggedInUser } = require('../lib/helpers');
const { emailCodeCheckLimiter } = require('../lib/rateLimits');
const { comparePassword, encryptPassword, isValidPassword } = require('../password');

const router = Router();

router.put('/reset', emailCodeCheckLimiter, async (_req, res) => {
  res.status(410).send({ error: 'Password authentication is disabled. Sign in with GitHub.' });
});

router.put('/', async (_req, res) => {
  res.status(410).send({ error: 'Password authentication is disabled. Sign in with GitHub.' });
});

module.exports = router;
