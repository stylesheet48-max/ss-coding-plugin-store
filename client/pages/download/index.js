import Ref from 'html-tag-js/ref';

export default async function DownloadPage() {
  const statusRef = Ref();
  const actionWrapRef = Ref();
  let health = null;

  try {
    const res = await fetch('/api/v1/health');
    if (res.ok) health = await res.json();
  } catch {
    // Render with safe defaults when offline or API unavailable
  }

  const apkUrl = health?.apkDownloadUrl && health.apkDownloadUrl !== '/download' ? health.apkDownloadUrl : '';
  const githubReleasesUrl = health?.githubReleasesUrl || 'https://github.com/stylesheet48-max/ss-coding-android/releases/latest';
  const pkg = health?.androidPackage || 'com.stylesheet.sscoding';
  const pluginParam = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('plugin') : null;
  const safePluginId = pluginParam && /^[a-z0-9][a-z0-9._-]{1,98}[a-z0-9]$/i.test(pluginParam) ? pluginParam : null;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const retryDeepLink = safePluginId
    ? `sscoding://plugin/install?id=${encodeURIComponent(safePluginId)}&meta=${encodeURIComponent(`${origin}/api/v1/plugin/${encodeURIComponent(safePluginId)}`)}&source=${encodeURIComponent(`${origin}/api/v1/plugin/download/${encodeURIComponent(safePluginId)}`)}`
    : null;

  return (
    <section id='download-app' style={{ maxWidth: '720px', margin: '32px auto', padding: '0 16px' }}>
      <div
        className='glass'
        style={{
          padding: '28px',
          borderRadius: '22px',
          background: 'var(--ss-surface-elevated, rgba(255,255,255,0.85))',
          border: '1px solid var(--ss-border, rgba(148,163,184,0.22))',
          boxShadow: 'var(--ss-shadow-lg, 0 18px 40px rgba(15,23,42,0.08))',
        }}
      >
        <span
          style={{
            display: 'inline-block',
            padding: '4px 12px',
            borderRadius: '999px',
            background: 'var(--ss-accent-soft, rgba(37,99,235,0.1))',
            color: 'var(--ss-accent, #2563eb)',
            fontSize: '0.78rem',
            fontWeight: 700,
          }}
        >
          Android IDE · {pkg}
        </span>
        <h1 style={{ margin: '12px 0 8px', fontSize: '1.65rem' }}>Get SS Coding for Android</h1>
        <p ref={statusRef} style={{ color: 'var(--page-muted, #475569)', lineHeight: 1.6, margin: '0 0 20px' }}>
          SS Coding is required to install and run <code>plugin.json</code> extensions directly on your Android device.
          Installing this website as a Web App gives you quick store access, while plugins execute inside the SS Coding Android IDE.
        </p>

        <div ref={actionWrapRef} style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
          {apkUrl ? (
            <a
              href={apkUrl}
              target='_blank'
              rel='noopener noreferrer'
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '12px 20px',
                borderRadius: '12px',
                background: 'var(--ss-accent, #2563eb)',
                color: '#fff',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              <span className='icon download' aria-hidden='true' />
              <span>Download Official SS Coding APK</span>
            </a>
          ) : (
            <>
              <a
                href={githubReleasesUrl}
                target='_blank'
                rel='noopener noreferrer'
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '12px 20px',
                  borderRadius: '12px',
                  background: 'var(--ss-accent, #2563eb)',
                  color: '#fff',
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                <span className='icon download' aria-hidden='true' />
                <span>Download Latest APK on GitHub</span>
              </a>
              <div
                style={{
                  flexBasis: '100%',
                  padding: '12px 16px',
                  borderRadius: '12px',
                  background: 'rgba(37,99,235,0.07)',
                  border: '1px solid rgba(37,99,235,0.2)',
                  color: 'var(--page-text, #0f172a)',
                  fontSize: '0.88rem',
                  lineHeight: 1.5,
                }}
              >
                Admins can set a direct APK URL via <code>SS_CODING_APK_URL</code> in <code>.env</code> (package:{' '}
                <code>{pkg}</code>).
              </div>
            </>
          )}
          <a
            href={safePluginId ? `/plugin/${encodeURIComponent(safePluginId)}` : '/plugins'}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '12px 18px',
              borderRadius: '12px',
              border: '1px solid var(--ss-border, rgba(148,163,184,0.3))',
              background: 'var(--ss-surface, #fff)',
              color: 'var(--page-text, #0f172a)',
              fontWeight: 600,
              textDecoration: 'none',
            }}
          >
            <span className='icon extension' aria-hidden='true' />
            <span>{safePluginId ? `Back to ${safePluginId}` : 'Browse Plugins'}</span>
          </a>
          {retryDeepLink && (
            <a
              href={retryDeepLink}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '12px 18px',
                borderRadius: '12px',
                background: 'var(--ss-accent-soft, rgba(37,99,235,0.12))',
                color: 'var(--ss-accent, #2563eb)',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              <span className='icon download' aria-hidden='true' />
              <span>Retry Install in SS Coding</span>
            </a>
          )}
        </div>

        <h2 style={{ fontSize: '1.05rem', margin: '0 0 8px' }}>Already have SS Coding installed?</h2>
        <ol style={{ margin: 0, paddingLeft: '20px', color: 'var(--page-muted, #475569)', lineHeight: 1.7, fontSize: '0.92rem' }}>
          <li>Open any plugin page and tap <strong>Install in SS Coding</strong> to launch the app via <code>sscoding://</code>.</li>
          <li>Confirm the plugin name, version, permissions, and source inside SS Coding.</li>
          <li>Or download the plugin <code>.zip</code> and install it via <strong>SS Coding → Settings → Plugins → + → Local</strong>.</li>
        </ol>
      </div>
    </section>
  );
}
