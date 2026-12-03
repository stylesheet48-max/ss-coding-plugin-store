import './style.scss';
import Reactive from 'html-tag-js/reactive';
import Ref from 'html-tag-js/ref';
import { clearAccountRedirect, getAccountRedirect } from 'lib/appSource';
import { getLoggedInUser, withRedirect } from 'lib/helpers';
import Router from 'lib/Router';
import logo from 'res/logo.svg';
import AppSignIn from './appSignIn';

export default async function Login({ redirect }) {
  redirect = getAccountRedirect(redirect);
  const errorText = Reactive('');
  const successText = Reactive('');
  const setupNotice = Reactive('');
  const setupNoticeRef = Ref();
  const errorBoxRef = Ref();
  const successBoxRef = Ref();
  const githubButton = Ref();
  const search = new URLSearchParams(window.location.search);
  const oauthRedirect = redirect === 'app' ? withRedirect('/login', 'app') : redirect;
  const authUrl = oauthRedirect ? `/oauth/github?redirect=${encodeURIComponent(oauthRedirect)}` : '/oauth/github';

  const setError = (msg) => {
    errorText.value = msg || '';
    if (errorBoxRef.el) errorBoxRef.el.hidden = !msg;
  };
  const setSuccess = (msg) => {
    successText.value = msg || '';
    if (successBoxRef.el) successBoxRef.el.hidden = !msg;
  };

  if (search.get('accountDeleted') === '1') {
    successText.value = 'Your SS Coding account has been deleted.';
  }

  try {
    const user = await getLoggedInUser({ force: true });
    if (user) {
      clearAccountRedirect();
      if (redirect === 'app') return <AppSignIn user={user} />;
      window.location.replace(redirect || '/');
      return null;
    }
  } catch {
    errorText.value = 'Unable to verify your current session. Check your connection and try signing in again.';
  }

  const linkError = search.get('error');
  if (linkError) {
    errorText.value = linkError;
    search.delete('error');
    const newSearch = search.toString();
    history.replaceState(history.state, '', `${location.pathname}${newSearch ? `?${newSearch}` : ''}`);
  }

  checkOAuthConfiguration();

  return (
    <section id='user-login'>
      <div className='glass login-card'>
        <div className='login-brand'>
          <img src={logo} alt='SS Coding' width='56' height='56' />
          <span className='login-badge'>GitHub Developer Auth</span>
        </div>

        <h1>Sign in to SS Coding</h1>
        <p className='login-subtitle'>
          Continue with your GitHub account to sign in, publish plugins, and sync your developer profile across web and Android.
        </p>

        <div ref={setupNoticeRef} className='login-setup-notice' role='status' hidden>
          <span className='icon info' aria-hidden='true' />
          <div>{setupNotice}</div>
        </div>

        <div ref={errorBoxRef} className='login-feedback login-feedback--error' role='alert' hidden={!errorText.value}>
          <span className='icon warning' aria-hidden='true' />
          <span>{errorText}</span>
        </div>

        <div ref={successBoxRef} className='login-feedback login-feedback--success' role='status' hidden={!successText.value}>
          <span className='icon check_circle' aria-hidden='true' />
          <span>{successText}</span>
        </div>

        <button
          ref={githubButton}
          type='button'
          className='github-signin-btn'
          onclick={() => {
            setError('');
            setSuccess('Redirecting to GitHub authorization…');
            if (githubButton.el) {
              githubButton.el.disabled = true;
              githubButton.el.classList?.add('loading');
              const label = githubButton.el.querySelector?.('.github-signin-label');
              if (label) label.textContent = 'Connecting to GitHub…';
            }
            window.location = authUrl;
          }}
        >
          <span className='icon github' aria-hidden='true' />
          <span className='github-signin-label'>Continue with GitHub</span>
        </button>

        <div className='login-meta-note'>
          <span className='icon verified' aria-hidden='true' />
          <span>New and existing accounts are authenticated securely through GitHub OAuth only.</span>
        </div>

        <p className='login-legal'>
          By continuing, you agree to our <a href='/terms'>Terms of Service</a> and <a href='/policy'>Privacy Policy</a>.
        </p>
      </div>
    </section>
  );

  async function checkOAuthConfiguration() {
    try {
      const response = await fetch('/oauth/status', { headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      if (data && data.github === false) {
        const callbackUrl = `${location.origin}/oauth/github/callback`;
        setupNotice.value = `GitHub OAuth is not configured on this server yet. Create a GitHub OAuth App with callback URL ${callbackUrl} and set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_CALLBACK_URL in .env, then restart the server.`;
        setupNoticeRef.el?.removeAttribute?.('hidden');
      }
    } catch {
      // Ignore network status probe failure; OAuth endpoint still validates configuration on submit.
    }
  }
}
