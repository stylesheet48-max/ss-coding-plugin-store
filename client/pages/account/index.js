import './style.scss';
import AjaxForm from 'components/ajaxForm';
import alert from 'components/dialogs/alert';
import Input from 'components/input';
import SendOtp from 'components/sendOtp';
import Reactive from 'html-tag-js/reactive';
import Ref from 'html-tag-js/ref';
import { getAccountRedirect, safeAccountRedirect } from 'lib/appSource';
import { getLoggedInUser, withRedirect } from 'lib/helpers';
import Router from 'lib/Router';
import DeleteAccount from './deleteAccount';

export default async function Profile({ mode = 'register', redirect }) {
  const isRegister = mode === 'register';
  if (isRegister) {
    const targetRedirect = getAccountRedirect(redirect);
    Router.loadUrl(withRedirect('/login', targetRedirect));
    return null;
  }

  redirect = safeAccountRedirect(redirect);
  const errorText = Reactive('');
  const successText = Reactive('');
  const errorMessage = <div className='error' role='alert' />;
  const successMessage = <div className='success' role='status' />;
  errorMessage.append(errorText);
  successMessage.append(successText);
  const otpInput = Ref();
  const sendOtpBtn = Ref();

  const user = await getLoggedInUser();
  if (!user) {
    window.location.href = withRedirect('/login', '/profile/edit');
    return null;
  }

  const search = new URLSearchParams(window.location.search);
  const linkError = search.get('error');
  if (linkError) {
    alert('Error', linkError, () => {
      search.delete('error');
      const newSearch = search.toString();
      Router.loadUrl(`${location.pathname}${newSearch ? `?${newSearch}` : ''}`);
    });
  }

  let email = user.email || '';

  otpInput.onref = () => {
    otpInput.el.style.display = 'none';
  };
  sendOtpBtn.onref = () => {
    sendOtpBtn.el.style.display = 'none';
  };

  return (
    <section id='register-user'>
      <AjaxForm
        className='glass user-form'
        loading={(form) => {
          errorText.value = '';
          successText.value = '';
          const submit = form.querySelector('button[type="submit"]');
          if (submit) submit.disabled = true;
        }}
        loadingEnd={(form) => {
          const submit = form.querySelector('button[type="submit"]');
          if (submit) {
            submit.disabled = false;
            submit.textContent = 'Update';
          }
        }}
        onloadend={onloadend}
        onerror={onerror}
        action='/api/user'
        method='put'
        autofill={true}
      >
        <h1>
          <span className='icon create' />
          Edit your Profile
        </h1>

        <div className='oauth-links'>
          <h3>
            <span className='icon github' /> Authentication
          </h3>
          <div className='oauth-link-item'>
            <span className='icon github oauth-link-icon' />
            <span className='oauth-link-label'>
              GitHub {user.github ? `(@${user.github})` : ''}{' '}
              <span className='icon check_circle oauth-status oauth-status--linked' title='Connected' />
            </span>
          </div>
        </div>

        <Input value={user?.name} type='text' name='name' label='Full name' placeholder='Your name' autocomplete='name' />

        <div className='email-otp-group'>
          <Input
            value={user.email}
            autocomplete='email'
            onchange={(e) => {
              email = e.target.value;
              updateEmailOtpUi();
            }}
            oninput={(e) => {
              email = e.target.value;
              updateEmailOtpUi();
              sendOtpBtn.refresh?.();
            }}
            type='email'
            name='email'
            label='Email address'
            placeholder='you@example.com'
          />
          <div className='verification-row'>
            <Input
              ref={otpInput}
              type='text'
              inputmode='numeric'
              autocomplete='one-time-code'
              name='otp'
              label='Email code'
              placeholder='Code from email'
            />
            <SendOtp ref={sendOtpBtn} className='otp-send-action' errorText={errorText} getEmail={() => email} />
          </div>
        </div>

        <h3>
          <span className='icon share' /> Social Links
        </h3>
        <div className='social-link'>
          <span className='icon earth' />
          <Input value={user.website} type='url' name='website' label='Website' placeholder='e.g. https://developer.dev' />
        </div>
        <div className='social-link'>
          <span className='icon github' />
          <Input value={user.github} type='text' name='github' label='GitHub' placeholder='e.g. username' />
        </div>
        <div className='social-link'>
          <span className='icon x' />
          <Input value={user.x} type='text' name='x' label='X' placeholder='e.g. handle' />
        </div>
        <div className='social-link'>
          <span className='icon linkedin' />
          <Input value={user.linkedin} type='text' name='linkedin' label='LinkedIn' placeholder='e.g. handle' />
        </div>

        {errorMessage}
        {successMessage}
        <button type='submit'>Update</button>
      </AjaxForm>
      {!user.isAdmin && user.role !== 'admin' && <DeleteAccount user={user} />}
    </section>
  );

  async function onloadend(data) {
    if (data.error) {
      errorText.value = data.error;
      return;
    }

    successText.value = 'Profile updated successfully.';
  }

  function onerror(error) {
    errorText.value = error.message || String(error);
  }

  function updateEmailOtpUi() {
    if (!otpInput.el || !sendOtpBtn.el) return;
    if (normalizeEmail(email) === normalizeEmail(user?.email)) {
      otpInput.el.style.display = 'none';
      sendOtpBtn.el.style.display = 'none';
      return;
    }

    otpInput.el.style.removeProperty('display');
    sendOtpBtn.el.style.removeProperty('display');
    sendOtpBtn.refresh?.();
  }
}

function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}
