import './style.scss';
import { getLoggedInUser } from 'lib/helpers';
import Router from 'lib/Router';

export default async function changePassword() {
  const user = await getLoggedInUser();
  if (!user) {
    Router.loadUrl('/login');
    return null;
  }

  return (
    <section id='change-password'>
      <div className='glass user-form' style={{ padding: '28px', textAlign: 'center' }}>
        <h1>
          <span className='icon github' aria-hidden='true' /> GitHub-Only Sign-In
        </h1>
        <p style={{ color: 'var(--page-muted)', lineHeight: 1.6, margin: '8px 0 20px' }}>
          SS Coding accounts use GitHub OAuth exclusively. Password changes are not required.
        </p>
        <a href='/profile/edit' className='btn btn--primary' style={{ display: 'inline-flex', justifyContent: 'center' }}>
          Back to Edit Profile
        </a>
      </div>
    </section>
  );
}
