import 'html-tag-js/dist/polyfill';
import 'core-js';

import './main.scss';
import './common.scss';
import 'res/icons/style.css';

import { setupHeaderTitle } from 'lib/headerTitle';
import { getLoggedInUser, hideLoading, invalidateLoggedInUser, showLoading } from 'lib/helpers';
import { applyRouteMetadata } from 'lib/pageMetadata';
import Router from 'lib/Router';
import Theme from 'lib/theme';
import light from 'themes/light';
import View, { addProButton, setDrawerOpen, updateAccountButton } from './main.view';

document.addEventListener('DOMContentLoaded', () => {
  showLoading();
  Theme(light);
  let initialDetail = app.querySelector('.public-detail');
  app.content = (
    <View
      appName='SS Coding'
      routes={[
        { href: '/', text: 'Store' },
        { href: '/plugins', text: 'Plugins' },
        { href: '/publish', text: 'Publish' },
        { href: '/faqs', text: 'FAQs' },
        { href: '/about', text: 'About' },
      ]}
    />
  );

  setupHeaderTitle(app.get('#main-header'));

  app.addEventListener('scroll', (e) => {
    const depth = Math.min(e.target.scrollTop / 80, 1);
    app.get('#main-header').style.cssText = `
      background-color: rgba(245, 249, 255, ${0.74 + depth * 0.2});
      backdrop-filter: blur(${12 + depth * 8}px);
      border-bottom-color: rgba(148, 163, 184, ${0.18 + depth * 0.16});
    `;
    if (e.target.scrollTop > 0) {
      app.classList.add('scrolled');
    } else {
      app.classList.remove('scrolled');
    }
  });
  // Render routes as soon as the DOM is ready. Ads, images, and account lookup
  // must not delay public content until the window load event.
  getLoggedInUser()
    .then((user) => {
      updateAccountButton(user);
      addProButton(user);
    })
    .catch((error) => {
      console.error('Failed to load account controls:', error);
      updateAccountButton();
      addProButton();
    });

  const main = app.get('main');
  if (initialDetail) main.append(initialDetail);
  else main.content = pagePlaceholder(window.location.pathname);

  Router.add('/admin', (_params, queries) => loadModule('admin', { queries }));
  Router.add('/add-payment-method/:mode?', (params) => loadModule('addPaymentMethod', params));
  Router.add('/faqs/:qHash?', (params) => loadModule('FAQs', params));
  Router.add('/download', () => loadModule('download'));
  Router.add('/docs/run-python', () => window.location.replace('/faqs'));
  Router.add('/policy', () => loadModule('privacyPolicy'));
  Router.add('/terms', () => loadModule('termsOfService'));
  Router.add('/refund', () => loadModule('refundPolicy'));
  Router.add('/contact', () => loadModule('contactUs'));
  Router.add('/about', () => loadModule('aboutUs'));

  if (process.env.RAZORPAY_ENABLED) {
    Router.add('/pro', (_params, query) => loadModule('pro', query));
    Router.add('/sponsors', (_params, query) => loadModule('sponsors', query));
    Router.add('/become-sponsor', (_params, query) => loadModule('becomeSponsor', query));
  }

  Router.add('/login', (_params, query) => loadModule('login', query));
  Router.add('/plugins', (_params, query) => loadModule('plugins', query));
  Router.add('/logout', logout);
  Router.add('/register', (_params, query) => loadModule('account', query));
  Router.add('/change-password', (_params, query) => loadModule('changePassword', query));
  Router.add('/api-keys', () => loadModule('apiKeys'));
  Router.add('/publish', (_params, query) => loadModule('publishPlugin', query));
  Router.add('/plugin/:id/:section?', (params, queries) => loadModule('plugin', { ...params, ...queries }));
  Router.add('/user/:userId?', () => Router.loadUrl(window.location.pathname.replace('/user', '/profile') + window.location.search));
  Router.add('/profile/edit', () => loadModule('account', { mode: 'edit' }));
  Router.add('/profile/:userId?', (params) => loadModule('user', params));
  Router.add('/earnings', (_params, query) => loadModule('earnings', query));
  Router.add('/update-plugin-editor/:id', (params) => loadModule('updatePluginEditor', params));
  Router.add('/orders', () => loadModule('orders'));

  // Server will redirect to respected provider
  Router.add('/oauth/*', () => window.location.reload());

  Router.add('/:filename(index.html?)?', () => loadModule('home'));

  Router.add('*', () => {
    hideLoading();
    main.content = <div className='error'>Cannot get '{window.location.pathname}'</div>;
  });

  if (!initialDetail) applyRouteMetadata(window.location.pathname);
  Router.listen();
  syncActiveNavigation();

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    setDrawerOpen?.(false);
    const userMenuToggler = document.getElementById('user-menu-toggler');
    if (userMenuToggler?.checked) userMenuToggler.checked = false;
  });

  Router.on('navigate', () => {
    applyRouteMetadata(window.location.pathname);
    syncActiveNavigation();
  });

  Router.on('navigate', (path) => {
    setDrawerOpen?.(false);
    const userMenuToggler = tag.get('#user-menu-toggler');
    if (userMenuToggler?.checked) {
      userMenuToggler.checked = false;
    }
    main.content = pagePlaceholder(path);
    app.scrollTop = 0;
  });

  function syncActiveNavigation() {
    if (typeof document?.querySelectorAll !== 'function') return;
    const currentFull = `${window.location.pathname}${window.location.search}`;
    const links = document.querySelectorAll('#main-header nav.desktop-nav a[href], #side-drawer a[href]');
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      const hasQuery = href.includes('?');
      const isMatch = hasQuery ? currentFull === href : window.location.pathname === href && !window.location.search;
      link.classList.toggle('active', isMatch);
      if (isMatch) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }

  function pagePlaceholder(path) {
    return path.startsWith('/plugin/') ? document.getElementById('plugin-skeleton')?.content?.firstElementChild?.cloneNode(true) || '' : '';
  }

  async function loadModule(module, props = {}) {
    const detail = initialDetail;
    initialDetail = null;
    const path = window.location.pathname;
    showLoading();
    try {
      const { default: Module } = await import(`./pages/${module}`);
      if (window.location.pathname !== path) return;
      hideLoading();
      const page = await (<Module {...props} initialDetail={detail} />);
      if (window.location.pathname === path && page !== detail) main.content = page;
    } catch (error) {
      if (window.location.pathname !== path) return;
      hideLoading();
      if (!detail?.isConnected) {
        main.content =
          module === 'plugin' ? (
            <div className='error'>
              Unable to load plugin. <a href='/plugins'>All plugins</a>
            </div>
          ) : (
            <div className='error'>Unable to load this page. Please reload to try again.</div>
          );
      }
      console.error('Could not load the interactive page', error);
    } finally {
      detail?.querySelector('.plugin-preview-body')?.removeAttribute('hidden');
    }
  }

  async function logout() {
    const path = window.location.pathname;
    showLoading();
    try {
      const res = await fetch('/api/login', { method: 'DELETE' });
      if (!res.ok) throw new Error(`Logout failed (HTTP ${res.status})`);
    } catch (error) {
      if (window.location.pathname === path) {
        hideLoading();
        main.content = <div className='error'>Couldn’t log out. Reload to try again.</div>;
      }
      console.error('Could not log out', error);
      return;
    }

    sessionStorage.clear();
    invalidateLoggedInUser();
    updateAccountButton();
    addProButton();
    if (window.location.pathname !== path) return;
    hideLoading();
    if (window.history.length > 1) {
      window.history.go(-1);
    } else {
      window.location = '/';
    }
  }

  initPwaSupport();
});

function initPwaSupport() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    document.getElementById('drawer-pwa-install')?.removeAttribute('hidden');
    window.dispatchEvent(new CustomEvent('sscoding:pwa-installable', { detail: { prompt: deferredPrompt } }));
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    document.getElementById('drawer-pwa-install')?.setAttribute('hidden', '');
    window.dispatchEvent(new CustomEvent('sscoding:pwa-installed'));
  });

  window.installSSCodingStorePwa = async () => {
    if (!deferredPrompt) return false;
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
    deferredPrompt = null;
    return choice?.outcome === 'accepted';
  };

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener?.('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    window.addEventListener('load', async () => {
      try {
        const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        document.addEventListener?.('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            registration.update().catch(() => {});
          }
        });
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              showPwaUpdateBanner(() => {
                installing.postMessage({ type: 'SKIP_WAITING' });
              });
            }
          });
        });
      } catch (error) {
        console.debug('Service worker registration skipped:', error?.message || error);
      }
    });
  }
}

function showPwaUpdateBanner(onReload) {
  if (document.getElementById('pwa-update-banner')) return;
  const banner = document.createElement('div');
  banner.id = 'pwa-update-banner';
  banner.setAttribute('role', 'status');
  banner.style.cssText =
    'position:fixed;bottom:16px;right:16px;z-index:9999;display:flex;align-items:center;gap:12px;padding:12px 16px;border-radius:14px;background:rgba(15,23,42,0.92);color:#fff;box-shadow:0 12px 32px rgba(15,23,42,0.25);font-size:13px;';
  const text = document.createElement('span');
  text.textContent = 'A new version of SS Coding Plugin Store is available.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Update';
  btn.style.cssText =
    'border:none;border-radius:8px;padding:6px 12px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer;';
  btn.onclick = onReload;
  banner.append(text, btn);
  document.body.appendChild(banner);
}
