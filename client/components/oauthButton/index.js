import './style.scss';
import Ref from 'html-tag-js/ref';
import { showLoading } from 'lib/helpers';

/**
 * @param {object} props
 * @param {'github'} [props.provider='github']
 * @param {string} [props.redirectUrl]
 */
export default function OAuthButton({ provider = 'github', redirectUrl }) {
  const authUrl = redirectUrl ? `/oauth/github?redirect=${encodeURIComponent(redirectUrl)}` : '/oauth/github';
  const button = Ref();

  return (
    <button
      type='button'
      title={authUrl}
      ref={button}
      className={`button oauth-button ${provider}`}
      onclick={() => {
        showLoading();
        button.el.disabled = true;
        window.location = authUrl;
      }}
    >
      <span className='icon github' aria-hidden='true' />
      <p>
        Continue with <span className='provider'>GitHub</span>
      </p>
    </button>
  );
}
