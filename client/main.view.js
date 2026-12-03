import './main.scss';
import AnnouncementBanner from 'components/announcementBanner';
import Reactive from 'html-tag-js/reactive';
import Ref from 'html-tag-js/ref';
import { getAccountRedirect, isIOSSource, safeAccountRedirect } from 'lib/appSource';
import { gravatar } from 'lib/helpers';
import logo from 'res/logo.svg';
import { isAccountRoute } from '../shared/adPolicy';

const accountButtonRef = Ref();
const drawerAccountRef = Ref();
const userMenuRef = Ref();
const userName = Reactive('Profile');

const DRAWER_SECTIONS = [
  {
    title: 'Marketplace',
    items: [
      { href: '/', label: 'Store Home', icon: 'store' },
      { href: '/plugins', label: 'Browse Plugins', icon: 'extension' },
      { href: '/plugins?orderBy=trending', label: 'Featured Plugins', icon: 'verified' },
      { href: '/plugins?orderBy=popular', label: 'Popular Plugins', icon: 'star' },
      { href: '/plugins?price=free', label: 'Free Plugins', icon: 'check_circle' },
      { href: '/plugins?editor=all', label: 'Categories', icon: 'code-fork' },
    ],
  },
  {
    title: 'Developers',
    items: [
      { href: '/profile', label: 'Developer Portal', icon: 'dashboard' },
      { href: '/publish', label: 'Publish Plugin', icon: 'publish' },
      { href: '/profile?tab=plugins', label: 'My Plugins', icon: 'create' },
    ],
  },
];

function saveLoginRedirect() {
  const redirect = safeAccountRedirect(`${location.pathname}${location.search}${location.hash}`);
  if (redirect) getAccountRedirect(redirect);
}

function renderDrawerGithubCta() {
  return (
    <a
      href='/login'
      className='drawer-github-cta'
      data-google-vignette='false'
      onclick={() => {
        saveLoginRedirect();
        closeDrawer();
      }}
    >
      <span className='drawer-item-icon drawer-github-icon' aria-hidden='true'>
        <span className='icon github' />
      </span>
      <span className='drawer-item-label'>Continue with GitHub</span>
    </a>
  );
}

/**
 * Toggle side navigation drawer visibility, aria-expanded, and background scroll lock.
 * @param {boolean} isOpen
 */
export function setDrawerOpen(isOpen) {
  if (typeof document === 'undefined') return;
  const open = Boolean(isOpen);

  document.body?.classList?.toggle('drawer-open', open);
  document.getElementById?.('app')?.classList?.toggle('drawer-open', open);

  const drawer = document.getElementById?.('side-drawer');
  if (drawer) {
    drawer.classList.toggle('is-open', open);
    drawer.setAttribute('aria-hidden', String(!open));
  }

  const backdrop = document.querySelector?.('.drawer-backdrop');
  backdrop?.classList?.toggle('is-open', open);

  const menuBtn = document.querySelector?.('.header-menu-btn');
  if (menuBtn) menuBtn.setAttribute('aria-expanded', String(open));
}

function closeDrawer() {
  setDrawerOpen(false);
}

export default ({ routes }) => (
  <>
    <input hidden type='checkbox' id='user-menu-toggler' />
    <AnnouncementBanner />
    <header id='main-header' data-name='header'>
      <button
        type='button'
        className='header-menu-btn icon menu'
        aria-label='Open navigation menu'
        aria-controls='side-drawer'
        aria-expanded='false'
        onclick={() => {
          const isCurrentlyOpen = document.getElementById?.('side-drawer')?.classList?.contains('is-open');
          setDrawerOpen(!isCurrentlyOpen);
        }}
      />
      <nav className='header-brand'>
        <a className='logo' href='/' data-google-vignette='false'>
          <img src={logo} alt='SS Coding' />
          <span className='logo-copy'>
            <span className='text'>SS Coding</span>
            <span className='brand-tag'>Plugin Store</span>
          </span>
        </a>
      </nav>
      <nav className='desktop-nav' aria-label='Main navigation'>
        {routes.map(({ href, text, icon }) => (
          <a href={href}>
            {icon && <span className={`icon ${icon}`} aria-hidden='true' />}
            <span>{text}</span>
          </a>
        ))}
      </nav>
      <nav className='header-actions'>
        <span ref={accountButtonRef} />
      </nav>
    </header>

    <div className='mask drawer-backdrop' aria-hidden='true' onclick={closeDrawer} />
    <aside id='side-drawer' aria-label='Navigation drawer' aria-hidden='true'>
      <div className='drawer-header'>
        <a className='drawer-brand' href='/' onclick={closeDrawer}>
          <img src={logo} alt='SS Coding' width='32' height='32' />
          <div className='drawer-brand-text'>
            <strong>SS Coding</strong>
            <span>Plugin Store</span>
          </div>
        </a>
        <button type='button' className='drawer-close' aria-label='Close navigation menu' onclick={closeDrawer}>
          <span className='icon clear' aria-hidden='true' />
        </button>
      </div>

      <div className='drawer-scroll'>
        {DRAWER_SECTIONS.map((section) => (
          <div className='drawer-group'>
            <div className='drawer-group-title'>{section.title}</div>
            <div className='drawer-group-list'>
              {section.items.map((item) => (
                <a href={item.href} className='drawer-item' onclick={closeDrawer}>
                  <span className='drawer-item-icon' aria-hidden='true'>
                    <span className={`icon ${item.icon}`} />
                  </span>
                  <span className='drawer-item-label'>{item.label}</span>
                </a>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className='drawer-footer'>
        <button
          type='button'
          id='drawer-pwa-install'
          className='drawer-item'
          hidden
          onclick={async () => {
            if (typeof window.installSSCodingStorePwa === 'function') {
              const accepted = await window.installSSCodingStorePwa();
              if (accepted) document.getElementById('drawer-pwa-install')?.setAttribute('hidden', '');
            }
          }}
        >
          <span className='drawer-item-icon' aria-hidden='true'>
            <span className='icon download' />
          </span>
          <span className='drawer-item-label'>Install Web App</span>
        </button>
        <div className='drawer-group-title'>Account</div>
        <div ref={drawerAccountRef} className='drawer-account-slot'>
          {renderDrawerGithubCta()}
        </div>
      </div>
    </aside>

    <main />
    <footer className='google-anno-skip'>
      <div className='footer-content'>
        <div className='footer-section footer-brand footer-card'>
          <a href='/' className='footer-logo'>
            <img src={logo} alt='SS Coding' />
            <div>
              <strong>SS Coding</strong>
              <span>Plugin Store</span>
            </div>
          </a>
          <p className='footer-description'>
            Plugin marketplace and developer portal for the SS Coding Android IDE. Discover community extensions or install straight into the app via{' '}
            <code>sscoding://</code>.
          </p>
          <div className='footer-chips'>
            <span className='footer-chip'>sscoding:// Handoff</span>
            <span className='footer-chip'>GitHub Sign-In</span>
          </div>
        </div>

        <div className='footer-section footer-card'>
          <h4>Marketplace</h4>
          <nav className='footer-links' aria-label='Marketplace links'>
            <a href='/'>
              <span className='icon store' aria-hidden='true' /> Store Home
            </a>
            <a href='/plugins'>
              <span className='icon extension' aria-hidden='true' /> Browse Plugins
            </a>
            <a href='/plugins?orderBy=popular'>
              <span className='icon star' aria-hidden='true' /> Popular Extensions
            </a>
            <a href='/plugins?price=free'>
              <span className='icon check_circle' aria-hidden='true' /> Free Plugins
            </a>
            <a href='/faqs'>
              <span className='icon info' aria-hidden='true' /> FAQs
            </a>
          </nav>
        </div>

        <div className='footer-section footer-card'>
          <h4>Developers</h4>
          <nav className='footer-links' aria-label='Developer links'>
            <a href='/profile'>
              <span className='icon dashboard' aria-hidden='true' /> Developer Portal
            </a>
            <a href='/publish'>
              <span className='icon publish' aria-hidden='true' /> Publish Plugin
            </a>
            <a href='/profile?tab=plugins'>
              <span className='icon create' aria-hidden='true' /> My Plugins
            </a>
            <a href='/api-keys'>
              <span className='icon vpn_key' aria-hidden='true' /> API Keys
            </a>
            <a href='/earnings'>
              <span className='icon attach_money' aria-hidden='true' /> Earnings
            </a>
          </nav>
        </div>

        <div className='footer-section footer-card'>
          <h4>Legal &amp; Support</h4>
          <nav className='footer-links' aria-label='Legal and support links'>
            <a href='/about'>
              <span className='icon verified' aria-hidden='true' /> About &amp; Licenses
            </a>
            <a href='/contact'>
              <span className='icon email' aria-hidden='true' /> Contact Support
            </a>
            <a href='/policy'>
              <span className='icon certificate' aria-hidden='true' /> Privacy Policy
            </a>
            <a href='/terms'>
              <span className='icon info' aria-hidden='true' /> Terms of Service
            </a>
            <a href='/refund'>
              <span className='icon refresh' aria-hidden='true' /> Refund Policy
            </a>
            <button type='button' data-cookie-settings>
              <span className='icon settings' aria-hidden='true' /> Cookie settings
            </button>
          </nav>
        </div>
      </div>

      <div className='footer-bottom'>
        <p>&copy; {new Date().getFullYear()} SS Coding Plugin Store. All rights reserved.</p>
        <p className='footer-love'>
          Built on open-source software under the <a href='/about'>MIT License</a> (Copyright &copy; 2020 Ajit Kumar / Acode Foundation).
        </p>
      </div>
    </footer>

    <label attr-for='user-menu-toggler' className='mask' />
    <div id='user-menu' ref={userMenuRef}>
      <a href='/profile'>
        <span className='icon person' />
        {userName}
      </a>
      <a href='/publish'>
        <span className='icon publish' />
        Publish Plugin
      </a>
      <a href='/profile/edit' data-google-vignette='false'>
        <span className='icon create' />
        Edit Profile
      </a>
      <a href='/orders'>
        <span className='icon shopping_cart' />
        My Orders
      </a>
      <a href='/api-keys' data-google-vignette='false'>
        <span className='icon vpn_key' />
        API Keys
      </a>
      <span className='divider' />
      <a href='/logout' className='danger-text' data-google-vignette='false'>
        <span className='icon logout' />
        Sign out
      </a>
    </div>
  </>
);

/**
 * Updates header & drawer account controls
 * @param {import('lib/helpers').User} user
 */
export function updateAccountButton(user) {
  /** @type {HTMLElement} */
  let button = null;
  let drawerAccountContent = null;

  if (!user) {
    button = (
      <a href='/login' className='header-login-btn' data-google-vignette='false' onclick={saveLoginRedirect}>
        <span className='icon github' aria-hidden='true' />
        <span>Sign in</span>
      </a>
    );

    drawerAccountContent = renderDrawerGithubCta();
  } else {
    const avatarUrl = user.avatar_url || gravatar(user.github);

    button = (
      <label
        className='user-avatar'
        attr-for='user-menu-toggler'
        onclick={(e) => {
          const target = e.currentTarget || e.target;
          const rect = target.getBoundingClientRect();

          userMenuRef.el.style.top = `${rect.bottom + 8}px`;
          userMenuRef.el.style.right = `${Math.max(12, window.innerWidth - rect.right)}px`;
        }}
      >
        <img src={avatarUrl} alt={user.name} />
      </label>
    );
    userName.value = user.name;

    drawerAccountContent = (
      <div className='drawer-account-actions'>
        <a href='/profile' className='drawer-user-card' onclick={closeDrawer}>
          <img src={avatarUrl} alt={user.name} width='32' height='32' />
          <div>
            <strong>{user.name}</strong>
            <span>{user.github ? `@${user.github} · GitHub` : 'GitHub Profile'}</span>
          </div>
        </a>
        <a href='/logout' className='drawer-signout-btn' data-google-vignette='false' onclick={closeDrawer}>
          <span className='drawer-item-icon drawer-signout-icon' aria-hidden='true'>
            <span className='icon logout' />
          </span>
          <span className='drawer-item-label'>Sign Out</span>
        </a>
      </div>
    );
  }

  accountButtonRef.el.replaceWith(button);
  accountButtonRef.el = button;

  if (typeof drawerAccountRef.el?.replaceChildren === 'function' && drawerAccountContent) {
    drawerAccountRef.el.replaceChildren(drawerAccountContent);
  }
}

export function addProButton(user) {
  const header = app.get('#main-header');

  if (!header) return;

  const navUser = header.get('nav.header-actions');

  if (isIOSSource() || isAccountRoute(location.pathname)) {
    navUser?.get('.get-pro-btn')?.remove();
    return;
  }

  if (navUser?.get('.get-pro-btn')) return;

  if (user?.isAdmin && navUser) {
    const loginLink = navUser.get('a') || navUser.get('label');
    navUser.insertBefore(
      <a href='/admin' className='get-pro-btn'>
        <span className='icon settings' /> Admin
      </a>,
      loginLink,
    );
  }
}
