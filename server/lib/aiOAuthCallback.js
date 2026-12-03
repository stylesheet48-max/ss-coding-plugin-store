const { createHash } = require('node:crypto');

const script = `
const link = document.getElementById('return');
const status = document.getElementById('status');
const query = new URLSearchParams(location.search);
const states = query.getAll('state');
const codes = query.getAll('code');
const errors = query.getAll('error');
const validState = states.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(states[0]);
const validCode = codes.length === 1 && codes[0].length > 0 && codes[0].length <= 4096;
const callback = new URL('sscoding://ai-agent/oauth/openrouter');
history.replaceState(null, '', location.pathname);
if (validState && ((validCode && errors.length === 0) || errors.length === 1)) {
  callback.searchParams.set('state', states[0]);
  if (errors.length === 1) callback.searchParams.set('error', 'access_denied');
  else callback.searchParams.set('code', codes[0]);
  link.href = callback.href;
  status.textContent = errors.length ? 'Sign-in was not approved. Return to SS Coding to try again.' : 'Returning to SS Coding…';
  try { location.replace(callback.href); } catch {}
} else {
  status.textContent = 'This sign-in link is incomplete or expired. Return to SS Coding and start sign-in again.';
}
`;
const scriptHash = createHash('sha256').update(script).digest('base64');
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Return to SS Coding</title>
<style>body{margin:0;padding:24px;min-height:100vh;box-sizing:border-box;display:grid;place-items:center;background:linear-gradient(155deg,#f5f9ff 0%,#eef4fc 100%);color:#0f172a;font:16px/1.5 Inter,system-ui,sans-serif}main{width:min(100%,420px);padding:28px;border-radius:20px;background:rgba(255,255,255,.88);border:1px solid rgba(148,163,184,.28);box-shadow:0 20px 48px rgba(15,23,42,.08)}h1{font-size:24px;margin:0 0 10px}p{color:#475569;margin:0}a{display:block;margin-top:24px;padding:14px 20px;border-radius:12px;background:#2563eb;color:#ffffff;text-align:center;font-weight:600;text-decoration:none}small{display:block;margin-top:16px;color:#64748b}</style>
</head><body><main><h1>Return to SS Coding</h1><p id="status">Completing OpenRouter sign-in…</p>
<a id="return" href="sscoding://ai-agent/oauth/openrouter">Return to SS Coding</a>
<small>If SS Coding does not open automatically, tap the button.</small>
<noscript>JavaScript is required to complete sign-in. Enable it and try again.</noscript>
</main><script>${script}</script></body></html>`;

module.exports = function aiOAuthCallback(_req, res) {
  res.set({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet',
    'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.type('html').send(html);
};
