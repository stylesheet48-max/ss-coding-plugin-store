// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { transformSync } from '@babel/core';
import tag from 'html-tag-js';
import Reactive from 'html-tag-js/reactive';
import Ref from 'html-tag-js/ref';

const root = path.resolve(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);

function loadModule(relPath, mocks = {}, globals = {}) {
  const source = fs.readFileSync(path.join(root, relPath), 'utf8');
  const { code } = transformSync(source, {
    filename: relPath,
    configFile: false,
    babelrc: false,
    presets: [['@babel/preset-env', { targets: { node: 'current' }, modules: 'commonjs' }]],
    plugins: ['html-tag-js/jsx/jsx-to-tag.js', 'html-tag-js/jsx/syntax-parser.js'],
  });
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    tag,
    document,
    window,
    location: window.location,
    history: window.history,
    URL,
    URLSearchParams,
    console,
    fetch: globalThis.fetch,
    app: document.body,
    ...globals,
    require(name) {
      if (name in mocks) return mocks[name];
      if (name === 'html-tag-js/reactive') return Reactive;
      if (name === 'html-tag-js/ref') return Ref;
      if (name.endsWith('.scss') || name.endsWith('.css')) return {};
      if (name.endsWith('.svg')) return '/logo.svg';
      return require(name);
    },
  });
  return module.exports;
}

describe('SS Coding Plugin Store redesign, drawer, footer, and GitHub-only auth UI', () => {
  it('defines centralized Light Glassmorphism CSS variables without any bottom navigation bar', () => {
    const mainScss = fs.readFileSync(path.join(root, 'client/main.scss'), 'utf8');
    const viewJs = fs.readFileSync(path.join(root, 'client/main.view.js'), 'utf8');

    expect(mainScss).toContain('color-scheme: light');
    expect(mainScss).toContain('--ss-bg-canvas: #eef4fc');
    expect(mainScss).toContain('--ss-accent: #2563eb');
    expect(mainScss).toContain('#side-drawer');
    expect(mainScss).not.toMatch(/class=['"][^'"]*bottom-nav/);
    expect(viewJs).toContain('SS Coding');
    expect(viewJs).toContain('Plugin Store');
    expect(viewJs).toContain('MIT License');
    expect(viewJs).not.toMatch(/bottom-nav|bottomNav/);
  });

  it('renders grouped glassmorphism side drawer and structured footer with valid icons and no broken links', () => {
    const iconsCss = fs.readFileSync(path.join(root, 'client/res/icons/style.css'), 'utf8');
    const viewMod = loadModule('client/main.view.js', {
      'components/announcementBanner': () => document.createElement('div'),
      'lib/appSource': { getAccountRedirect: vi.fn(), isIOSSource: () => false, safeAccountRedirect: (v) => v },
      'lib/helpers': { gravatar: () => '/avatar.png' },
      '../shared/adPolicy': { isAccountRoute: () => false },
    });

    document.body.innerHTML = '';
    const tree = viewMod.default({
      routes: [
        { href: '/', text: 'Store' },
        { href: '/plugins', text: 'Plugins' },
        { href: '/publish', text: 'Publish' },
      ],
    });
    if (Array.isArray(tree)) document.body.append(...tree);
    else if (tree instanceof Node) document.body.append(tree);
    else if (tree && typeof tree[Symbol.iterator] === 'function') document.body.append(...tree);
    else document.body.append(tree);

    viewMod.updateAccountButton(null);

    const drawer = document.getElementById('side-drawer');
    expect(drawer).not.toBeNull();
    expect(document.querySelectorAll('#side-drawer')).toHaveLength(1);
    expect(drawer.querySelector('.drawer-header img')).not.toBeNull();
    expect(drawer.querySelector('.drawer-close')).not.toBeNull();
    expect(drawer.querySelector('.drawer-scroll')).not.toBeNull();
    expect(drawer.querySelector('.drawer-footer')).not.toBeNull();

    const drawerGroups = [...drawer.querySelectorAll('.drawer-group-title')].map((el) => el.textContent);
    expect(drawerGroups).toEqual(['Marketplace', 'Developers', 'Account']);
    const marketplaceLabels = [...drawer.querySelectorAll('.drawer-group:first-child .drawer-item-label')].map((el) => el.textContent);
    expect(marketplaceLabels).toEqual([
      'Store Home',
      'Browse Plugins',
      'Featured Plugins',
      'Popular Plugins',
      'Free Plugins',
      'Categories',
    ]);
    const developerLabels = [...drawer.querySelectorAll('.drawer-group:nth-child(2) .drawer-item-label')].map((el) => el.textContent);
    expect(developerLabels).toEqual(['Developer Portal', 'Publish Plugin', 'My Plugins']);
    expect(drawer.querySelector('a[href="/login"]')?.textContent).toContain('Continue with GitHub');

    // Opening via header menu button adds is-open & locks background scrolling; close button / item / backdrop unlocks cleanly
    const menuBtn = document.querySelector('.header-menu-btn');
    const backdrop = document.querySelector('.drawer-backdrop');
    expect(menuBtn).not.toBeNull();
    menuBtn.click();
    expect(drawer.classList.contains('is-open')).toBe(true);
    expect(backdrop.classList.contains('is-open')).toBe(true);
    expect(document.body.classList.contains('drawer-open')).toBe(true);

    drawer.querySelector('.drawer-close').click();
    expect(drawer.classList.contains('is-open')).toBe(false);
    expect(backdrop.classList.contains('is-open')).toBe(false);
    expect(document.body.classList.contains('drawer-open')).toBe(false);

    viewMod.setDrawerOpen(true);
    expect(drawer.classList.contains('is-open')).toBe(true);
    drawer.querySelector('.drawer-item[href="/plugins"]').click();
    expect(drawer.classList.contains('is-open')).toBe(false);
    expect(document.body.classList.contains('drawer-open')).toBe(false);

    viewMod.setDrawerOpen(true);
    backdrop.click();
    expect(drawer.classList.contains('is-open')).toBe(false);

    // Verify footer sections & MIT License
    const footer = document.querySelector('footer');
    expect(footer.querySelectorAll('.footer-card').length).toBe(4);
    expect(footer.querySelector('[data-cookie-settings]')).not.toBeNull();
    expect(footer.textContent).toContain('MIT License');

    // Verify REAL CSS cascade across Desktop (1280), Tablet (768), and narrow Android width (320)
    const sass = require('sass');
    const compiledMain = sass.compile(path.join(root, 'client/main.scss'), { style: 'compressed' }).css;
    const compiledCommon = sass.compile(path.join(root, 'client/common.scss'), { style: 'compressed' }).css;
    const styleEl = document.createElement('style');
    document.head.append(styleEl);

    const assertDrawerStylesForViewport = (viewportWidth) => {
      const activeCss = compiledMain.replace(/@media screen and \(max-width:\s*(\d+)px\)\{/g, (_m, maxPx) =>
        viewportWidth <= Number(maxPx) ? '@media all{' : '@media not all{',
      );
      styleEl.textContent = `${activeCss}\n${compiledCommon}`;

      const menuStyle = getComputedStyle(menuBtn);
      expect(menuStyle.display).toBe('inline-flex');
      expect(menuStyle.marginTop).toBe('0px');

      const drawerStyle = getComputedStyle(drawer);
      expect(drawerStyle.display).toBe('flex');
      expect(drawerStyle.flexDirection).toBe('column');
      expect(drawerStyle.position).toBe('fixed');
      expect(drawerStyle.left).toBe('0px');
      expect(drawerStyle.top).toBe('0px');
      expect(drawerStyle.textAlign).toBe('left');

      const closeStyle = getComputedStyle(drawer.querySelector('.drawer-close'));
      expect(closeStyle.display).toBe('inline-flex');
      expect(closeStyle.marginTop).toBe('0px');
      expect(closeStyle.marginBottom).toBe('0px');

      const scrollStyle = getComputedStyle(drawer.querySelector('.drawer-scroll'));
      expect(scrollStyle.overflowY).toBe('auto');
      expect(scrollStyle.overflowX).toBe('hidden');
      expect(['0', '0px']).toContain(scrollStyle.minHeight);

      const firstItem = drawer.querySelector('.drawer-item');
      const itemStyle = getComputedStyle(firstItem);
      expect(itemStyle.marginLeft).toBe('0px');
      expect(itemStyle.marginRight).toBe('0px');
      expect(itemStyle.marginTop).toBe('0px');
      expect(itemStyle.marginBottom).toBe('0px');
      expect(itemStyle.width).toBe('100%');
      expect(itemStyle.justifyContent).toBe('flex-start');
      expect(itemStyle.textAlign).toBe('left');

      const brandStyle = getComputedStyle(drawer.querySelector('.drawer-brand'));
      expect(brandStyle.marginLeft).toBe('0px');
      expect(brandStyle.marginRight).toBe('0px');
      expect(brandStyle.justifyContent).toBe('flex-start');

      const groupTitleStyle = getComputedStyle(drawer.querySelector('.drawer-group-title'));
      expect(groupTitleStyle.textAlign).toBe('left');

      const githubCta = drawer.querySelector('.drawer-github-cta');
      if (githubCta) {
        const githubCtaStyle = getComputedStyle(githubCta);
        expect(githubCtaStyle.marginLeft).toBe('0px');
        expect(githubCtaStyle.marginTop).toBe('0px');
        expect(githubCtaStyle.justifyContent).toBe('flex-start');
        expect(githubCtaStyle.width).toBe('100%');
      }

      const footerLogoStyle = getComputedStyle(footer.querySelector('.footer-logo'));
      expect(footerLogoStyle.marginLeft).toBe('0px');
    };

    for (const vw of [320, 768, 1280]) {
      assertDrawerStylesForViewport(vw);
    }

    // Verify authenticated state renders left-aligned profile & Sign Out in pinned footer account section
    viewMod.updateAccountButton({ id: 1, name: 'Dev User', github: 'devuser', avatar_url: '/u.png' });
    const userCard = drawer.querySelector('.drawer-footer .drawer-user-card');
    const signOutBtn = drawer.querySelector('.drawer-footer a[href="/logout"]');
    expect(userCard?.textContent).toContain('@devuser');
    expect(signOutBtn?.textContent).toContain('Sign Out');
    expect(getComputedStyle(userCard).marginLeft).toBe('0px');
    expect(getComputedStyle(userCard).justifyContent).toBe('flex-start');
    expect(getComputedStyle(signOutBtn).marginLeft).toBe('0px');
    expect(getComputedStyle(signOutBtn).justifyContent).toBe('flex-start');

    styleEl.remove();

    // Verify CSS rules for scrollable body, safe-area padding, edge-anchored drawer, and zero fixed clipping
    const mainScss = fs.readFileSync(path.join(root, 'client/main.scss'), 'utf8');
    expect(mainScss).toContain('min-height: 0');
    expect(mainScss).toContain('overflow-y: auto');
    expect(mainScss).toContain('safe-area-inset-bottom');
    expect(mainScss).toContain('touch-action: none');
    expect(mainScss).toContain('border-radius: 0 20px 20px 0');

    // Every rendered icon class inside drawer and footer must exist in client/res/icons/style.css
    const iconEls = document.querySelectorAll('#side-drawer .icon, footer .icon, #main-header .icon');
    for (const el of iconEls) {
      const classes = [...el.classList].filter((c) => !['icon', 'drawer-item-arrow', 'header-menu-btn'].includes(c));
      expect(classes.length).toBeGreaterThan(0);
      for (const iconName of classes) {
        expect(iconsCss).toContain(`.${iconName}`);
      }
    }

    // No unwanted legacy Acode community links remain in header/drawer/footer
    expect(document.body.innerHTML).not.toMatch(/t\.me\/foxdebug_acode|docs\.acode\.app|acode-foundation\/acode\/issues/i);
  }, 20000);

  it('renders GitHub-only Sign in UI with no email, password, Google, or Apple auth controls', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ github: false }) });
    const loginMod = loadModule(
      'client/pages/login/index.js',
      {
        'lib/appSource': { clearAccountRedirect: vi.fn(), getAccountRedirect: (v) => v },
        'lib/helpers': { getLoggedInUser: async () => null, withRedirect: (p, r) => (r ? `${p}?redirect=${r}` : p) },
        'lib/Router': { loadUrl: vi.fn() },
        './appSignIn': () => document.createElement('div'),
      },
      { fetch: fetchMock },
    );

    const section = await loginMod.default({ redirect: '/publish' });
    expect(section.querySelector('h1')?.textContent).toBe('Sign in to SS Coding');
    const githubBtn = section.querySelector('button.github-signin-btn');
    expect(githubBtn).not.toBeNull();
    expect(githubBtn.textContent).toContain('Continue with GitHub');
    expect(section.querySelector('a[href="/policy"]')).not.toBeNull();
    expect(section.querySelector('a[href="/terms"]')).not.toBeNull();

    // Ensure setup notice becomes visible asynchronously when /oauth/status returns { github: false }
    await new Promise((resolve) => setTimeout(resolve, 0));
    const setupNoticeEl = section.querySelector('.login-setup-notice');
    expect(setupNoticeEl).not.toBeNull();
    expect(setupNoticeEl.hasAttribute('hidden')).toBe(false);
    expect(setupNoticeEl.textContent).toContain('GITHUB_CLIENT_ID');

    // Ensure Google, Apple, and email/password inputs are completely absent
    expect(section.querySelector('input[type="email"]')).toBeNull();
    expect(section.querySelector('input[type="password"]')).toBeNull();
    expect(section.textContent).not.toMatch(/Google|Apple|Create Account|Forgot password/i);
  });

  it('wires sscoding://plugin/install deep link and ZIP download fallback on plugin pages', () => {
    const pluginJs = fs.readFileSync(path.join(root, 'client/pages/plugin/index.js'), 'utf8');
    const routerJs = fs.readFileSync(path.join(root, 'client/lib/Router.js'), 'utf8');

    expect(pluginJs).toContain('sscoding://plugin/install?id=');
    expect(pluginJs).toContain('Install in SS Coding');
    expect(pluginJs).toContain('Download ZIP');
    expect(pluginJs).toContain('/api/v1/plugin/download/');
    expect(routerJs).toContain("href.startsWith('sscoding://')");
  });
});
