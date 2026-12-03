import './style.scss';

import Reactive from 'html-tag-js/reactive';
import Ref from 'html-tag-js/ref';
import Router from 'lib/Router';
import { calcRating } from 'lib/helpers';
import logo from 'res/logo.svg';

const QUICK_FILTERS = [
  { label: 'All Plugins', href: '/plugins' },
  { label: 'Popular', href: '/plugins?orderBy=popular' },
  { label: 'Trending', href: '/plugins?orderBy=trending' },
  { label: 'CodeMirror', href: '/plugins?editor=cm' },
  { label: 'Universal', href: '/plugins?editor=all' },
  { label: 'Free', href: '/plugins?price=free' },
  { label: 'Paid', href: '/plugins?price=paid' },
];

export default function home() {
  const pluginCount = Reactive('0');
  const countLoaded = Reactive(false);
  const featuredMount = Ref();
  const latestMount = Ref();
  const searchInput = Ref();

  loadStorefrontData();

  return (
    <section id='home'>
      <div className='home-hero-card'>
        <div className='home-eyebrow'>
          <img src={logo} alt='' width='20' height='20' />
          <span>SS Coding Android IDE · Plugin Store</span>
        </div>
        <h1>
          Extend <span className='brand-gradient'>SS Coding</span> with powerful plugins.
        </h1>
        <p className='home-lede'>
          Browse language servers, themes, formatters, terminal tools, and developer utilities built for SS Coding.
          Install directly into the Android app with one tap or download standard <code>plugin.json</code> ZIP packages.
        </p>

        <form
          className='home-search-form'
          onsubmit={(event) => {
            event.preventDefault();
            const q = searchInput.el?.value?.trim() || '';
            Router.loadUrl(q ? `/plugins?q=${encodeURIComponent(q)}` : '/plugins');
          }}
        >
          <span className='icon search' aria-hidden='true' />
          <input
            ref={searchInput}
            type='search'
            name='q'
            aria-label='Search SS Coding plugins'
            placeholder='Search plugins, language tools, themes...'
          />
          <button type='submit'>Search</button>
        </form>

        <div className='home-quick-filters' role='navigation' aria-label='Marketplace quick filters'>
          {QUICK_FILTERS.map((item) => (
            <a href={item.href} className='home-filter-pill'>
              {item.label}
            </a>
          ))}
        </div>

        <div className='home-cta-row'>
          <a href='/plugins' className='home-btn home-btn-primary'>
            <span className='icon extension' aria-hidden='true' />
            Browse All Plugins
          </a>
          <a href='/publish' className='home-btn home-btn-secondary'>
            <span className='icon publish' aria-hidden='true' />
            Developer Portal &amp; Publish
          </a>
        </div>

        <div className='home-stats-strip'>
          <div className='home-stat'>
            <strong>{countLoaded.value ? pluginCount : '—'}</strong>
            <span>Published plugins</span>
          </div>
          <div className='home-stat'>
            <strong>
              <code>sscoding://</code>
            </strong>
            <span>Direct Android app install</span>
          </div>
          <div className='home-stat'>
            <strong>ZIP + JSON</strong>
            <span>Standard Acode-compatible format</span>
          </div>
        </div>
      </div>

      <div ref={featuredMount} className='store-shelf-mount'>
        <div className='store-shelf-placeholder'>Loading featured marketplace plugins...</div>
      </div>

      <div ref={latestMount} className='store-shelf-mount' />

      <div className='store-bento-grid'>
        <article className='store-bento-card'>
          <span className='bento-icon'>
            <span className='icon download' aria-hidden='true' />
          </span>
          <h3>Direct App Handoff</h3>
          <p>
            Tap <strong>Install in SS Coding</strong> on any plugin page to launch the SS Coding Android IDE via{' '}
            <code>sscoding://plugin/install</code>, preview metadata, and confirm installation safely.
          </p>
        </article>
        <article className='store-bento-card'>
          <span className='bento-icon'>
            <span className='icon verified' aria-hidden='true' />
          </span>
          <h3>Security Scanned Packages</h3>
          <p>
            Every plugin upload and update runs through automated package verification and administrator moderation
            before reaching users.
          </p>
        </article>
        <article className='store-bento-card'>
          <span className='bento-icon'>
            <span className='icon publish' aria-hidden='true' />
          </span>
          <h3>Open Developer Ecosystem</h3>
          <p>
            Publish plugins in standard ZIP format with <code>plugin.json</code>, inspect live download metrics, and
            release updates with changelog tracking.
          </p>
        </article>
      </div>
    </section>
  );

  async function loadStorefrontData() {
    try {
      const [homeRes, newestRes] = await Promise.allSettled([
        fetch('/api/plugins/home/list').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/plugin?orderBy=newest&limit=6').then((r) => (r.ok ? r.json() : null)),
      ]);

      const homeData = homeRes.status === 'fulfilled' ? homeRes.value : null;
      const newestData = newestRes.status === 'fulfilled' ? newestRes.value : null;

      if (homeData && typeof homeData.count === 'number') {
        pluginCount.value = homeData.count.toLocaleString();
        countLoaded.value = true;
      }

      const featuredList = Array.isArray(homeData?.plugins) ? homeData.plugins.slice(0, 6) : [];
      renderShelf(featuredMount.el, {
        title: 'Popular & Featured Plugins',
        subtitle: 'Most downloaded extensions ready for SS Coding Android IDE.',
        seeAllHref: '/plugins?orderBy=popular',
        plugins: featuredList,
        emptyText: 'No published plugins in the database yet. Sign in and upload plugins via the Developer Portal.',
      });

      const newestList = Array.isArray(newestData) ? newestData.slice(0, 6) : [];
      if (newestList.length > 0) {
        renderShelf(latestMount.el, {
          title: 'Recently Added Plugins',
          subtitle: 'Fresh releases and updated extensions from community developers.',
          seeAllHref: '/plugins?orderBy=newest',
          plugins: newestList,
        });
      }
    } catch {
      renderShelf(featuredMount.el, {
        title: 'Popular & Featured Plugins',
        subtitle: 'Browse community extensions for SS Coding.',
        seeAllHref: '/plugins',
        plugins: [],
        emptyText: 'Marketplace catalog is loading or requires an active backend API server.',
      });
    }
  }
}

function renderShelf(container, { title, subtitle, seeAllHref, plugins, emptyText }) {
  if (!container) return;
  container.content = (
    <div className='store-shelf'>
      <div className='store-shelf__head'>
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <a href={seeAllHref} className='store-shelf__more'>
          View all <span className='icon navigate_next' aria-hidden='true' />
        </a>
      </div>
      {plugins.length ? (
        <div className='store-shelf__grid'>
          {plugins.map((plugin) => (
            <StorePluginCard plugin={plugin} />
          ))}
        </div>
      ) : (
        emptyText && <div className='store-shelf__empty'>{emptyText}</div>
      )}
    </div>
  );
}

function StorePluginCard({ plugin }) {
  const { id, name, author, version, downloads = 0, price, currencySymbol, votes_up: upVotes = 0, votes_down: downVotes = 0, supported_editor: editor } = plugin;
  return (
    <a href={`/plugin/${id}`} className='store-card'>
      <div className='store-card__top'>
        <img src={`/plugin-icon/${id}`} alt='' width='56' height='56' loading='lazy' decoding='async' />
        <div className='store-card__badges'>
          {Number(price) > 0 ? (
            <span className='store-pill store-pill--paid'>
              {currencySymbol || '₹'}
              {price}
            </span>
          ) : (
            <span className='store-pill store-pill--free'>Free</span>
          )}
          {editor && <span className='store-pill store-pill--editor'>{editor === 'all' ? 'Universal' : editor.toUpperCase()}</span>}
        </div>
      </div>
      <h3 className='store-card__title'>{name}</h3>
      <p className='store-card__author'>{author || 'Community developer'}</p>
      <div className='store-card__meta'>
        <span>
          <span className='icon download' aria-hidden='true' /> {Number(downloads).toLocaleString()}
        </span>
        {version && <span>v{version}</span>}
        {(upVotes > 0 || downVotes > 0) && <span>{calcRating(upVotes, downVotes)}</span>}
      </div>
    </a>
  );
}
