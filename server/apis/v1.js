const { Router } = require('express');
const db = require('../lib/db');
const Plugin = require('../entities/plugin');
const Order = require('../entities/purchaseOrder');
const { getLoggedInUser } = require('../lib/helpers');
const { isGitHubConfigured } = require('../lib/oauth');
const { enrichPluginMetadata, getPluginPackageStats } = require('../lib/pluginPackageMeta');
const { getPublicOrigin } = require('../lib/publicMetadata');
const { SS_CODING_PACKAGE, SS_CODING_DOWNLOAD_URL, GITHUB_RELEASES_URL } = require('../../shared/appLinks');

let cachedLegacyApis = null;
function getLegacyApis() {
  if (!cachedLegacyApis) {
    cachedLegacyApis = require('../routes/apis');
  }
  return cachedLegacyApis;
}

const ID_REGEX = /^[a-z0-9][a-z0-9._-]{1,98}[a-z0-9]$/i;
const MAX_BATCH_UPDATE_CHECK = 200;

function compareSemverGreater(a, b) {
  if (!a || !b) return false;
  const pa = String(a).replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

function resolveRequestOrigin(req) {
  const host = req.get?.('host');
  if (host) {
    const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    if (proto === 'http' || proto === 'https') {
      return `${proto}://${host}`;
    }
  }
  return getPublicOrigin();
}

const v1 = Router();

v1.get('/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const ping = db.prepare('SELECT 1 AS ok').get();
    if (!ping || ping.ok !== 1) {
      return res.status(503).json({
        ok: false,
        status: 'degraded',
        apiVersion: 'v1',
        service: 'ss-coding-plugin-store',
        database: 'unavailable',
        error: 'Database check failed.',
        timestamp: new Date().toISOString(),
      });
    }

    let publishedPlugins = null;
    try {
      const row = db.prepare('SELECT COUNT(*) AS count FROM plugin WHERE status = 1').get();
      publishedPlugins = Number(row?.count ?? 0);
    } catch {
      publishedPlugins = null;
    }

    return res.json({
      ok: true,
      status: 'ok',
      apiVersion: 'v1',
      service: 'ss-coding-plugin-store',
      database: 'connected',
      publishedPlugins,
      origin: resolveRequestOrigin(_req),
      authProvider: 'github',
      githubOAuthConfigured: isGitHubConfigured(),
      androidPackage: process.env.ANDROID_APP_PACKAGE || SS_CODING_PACKAGE,
      apkDownloadUrl: process.env.SS_CODING_APK_URL || process.env.ANDROID_APK_URL || SS_CODING_DOWNLOAD_URL,
      githubReleasesUrl: GITHUB_RELEASES_URL,
      timestamp: new Date().toISOString(),
    });
  } catch {
    return res.status(503).json({
      ok: false,
      status: 'degraded',
      apiVersion: 'v1',
      service: 'ss-coding-plugin-store',
      database: 'unavailable',
      error: 'Critical database dependency unavailable.',
      timestamp: new Date().toISOString(),
    });
  }
});

v1.get('/app/install-info/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const id = String(req.params.id || '').trim().toLowerCase();
    if (!ID_REGEX.test(id)) {
      return res.status(400).json({ ok: false, error: 'Invalid plugin ID format.' });
    }

    const [row] = await Plugin.get(
      [
        ...Plugin.minColumns,
        Plugin.DESCRIPTION,
        Plugin.CHANGELOGS,
        Plugin.CONTRIBUTORS,
        Plugin.AUTHOR_GITHUB,
        Plugin.STATUS,
      ],
      [Plugin.ID, id],
    );

    const loggedInUser = await getLoggedInUser(req);
    const isAdminOrOwner = Boolean(loggedInUser?.isAdmin || (loggedInUser && row && loggedInUser.id === row.user_id));

    if (!row || row.status === Plugin.STATUS_DELETED || (row.status !== Plugin.STATUS_APPROVED && !isAdminOrOwner)) {
      return res.status(404).json({ ok: false, error: 'Plugin not found or not published.' });
    }

    let owned = !row.price || Boolean(loggedInUser?.isAdmin && loggedInUser.authType === 'app');
    if (row.price && loggedInUser && !owned) {
      const [order] = await Order.for('internal').get(
        [Order.ID],
        [
          [Order.USER_ID, loggedInUser.id],
          [Order.PLUGIN_ID, row.id],
          [Order.STATE, Order.STATE_PURCHASED],
        ],
      );
      owned = Boolean(order);
    }

    const origin = resolveRequestOrigin(req);
    const enriched = enrichPluginMetadata({ ...row, owned }, { origin });
    const appVersionCode = Number.parseInt(req.query?.appVersionCode, 10);
    const clientEditor = typeof req.query?.editor === 'string' && req.query.editor ? req.query.editor.trim().toLowerCase() : null;
    if (Number.isFinite(appVersionCode) || clientEditor) {
      const minVc = Number(enriched.min_version_code ?? -1);
      const supportedEditor = enriched.supported_editor || 'cm';
      const versionOk = !Number.isFinite(appVersionCode) || minVc <= appVersionCode;
      const editorOk = !clientEditor || supportedEditor === 'all' || supportedEditor === clientEditor;
      const compatible = Boolean(versionOk && editorOk);
      let compatibilityReason = null;
      if (!versionOk) {
        compatibilityReason = `Requires SS Coding versionCode >= ${minVc}`;
      } else if (!editorOk) {
        compatibilityReason = `Requires editor '${supportedEditor}' (client is '${clientEditor}')`;
      }
      enriched.compatibility = {
        ...enriched.compatibility,
        compatible,
        reason: compatibilityReason,
      };
    }
    if (!isAdminOrOwner) {
      delete enriched.status;
    }

    res.json({
      ok: true,
      plugin: enriched,
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message || 'Unable to load plugin install metadata.' });
  }
});

v1.post('/plugins/check-updates', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const items = Array.isArray(req.body?.plugins) ? req.body.plugins : null;
    if (!items) {
      return res.status(400).json({ ok: false, error: 'Expected { plugins: [{ id, version }] } payload.' });
    }
    if (items.length > MAX_BATCH_UPDATE_CHECK) {
      return res.status(400).json({ ok: false, error: `Maximum ${MAX_BATCH_UPDATE_CHECK} plugins per update check.` });
    }

    const appVersionCode = Number.parseInt(req.body?.appVersionCode, 10);
    const clientEditor = typeof req.body?.editor === 'string' ? req.body.editor : 'cm';
    const validItems = items
      .filter((item) => item && typeof item.id === 'string' && ID_REGEX.test(item.id.trim()))
      .map((item) => ({ id: item.id.trim().toLowerCase(), version: String(item.version || '0.0.0').trim() }));

    if (!validItems.length) {
      return res.json({ ok: true, checkedCount: 0, updates: [] });
    }

    const ids = [...new Set(validItems.map((i) => i.id))];
    const rows = await Plugin.get(
      [Plugin.ID, Plugin.NAME, Plugin.VERSION, Plugin.MIN_VERSION_CODE, Plugin.SUPPORTED_EDITOR, Plugin.PRICE],
      [
        [Plugin.ID, ids, 'IN'],
        [Plugin.STATUS, Plugin.STATUS_APPROVED],
      ],
    );

    const byId = new Map(rows.map((r) => [String(r.id).toLowerCase(), r]));
    const origin = resolveRequestOrigin(req);
    const updates = [];

    for (const item of validItems) {
      const remote = byId.get(item.id);
      if (!remote) continue;
      if (!compareSemverGreater(remote.version, item.version)) continue;

      const stats = getPluginPackageStats(remote.id);
      const minVc = Number(remote.min_version_code ?? -1);
      const editorSupported = !remote.supported_editor || remote.supported_editor === 'all' || remote.supported_editor === clientEditor;
      const versionCompatible = !Number.isFinite(appVersionCode) || minVc <= appVersionCode;

      updates.push({
        id: remote.id,
        name: remote.name,
        currentVersion: item.version,
        latestVersion: remote.version,
        sha256: stats.sha256,
        package_size: stats.packageSize,
        min_version_code: minVc,
        supported_editor: remote.supported_editor || 'cm',
        compatible: Boolean(editorSupported && versionCompatible),
        price: Number(remote.price || 0),
        meta_url: `${origin}/api/v1/plugin/${encodeURIComponent(remote.id)}`,
        download_url: `${origin}/api/v1/plugin/download/${encodeURIComponent(remote.id)}`,
      });
    }

    res.json({
      ok: true,
      checkedCount: validItems.length,
      updates,
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message || 'Failed to check plugin updates.' });
  }
});

v1.get('/app/sync', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const user = await getLoggedInUser(req);
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Not authenticated.' });
    }

    const ownedOrders = await Order.for('internal').get(
      [Order.PLUGIN_ID],
      [
        [Order.USER_ID, user.id],
        [Order.STATE, Order.STATE_PURCHASED],
      ],
    );

    res.json({
      ok: true,
      user: {
        id: user.id,
        name: user.name,
        github: user.github,
        avatar_url: user.avatar_url,
        role: user.role,
        verified: user.verified,
        acode_pro: user.acode_pro,
        isAdmin: Boolean(user.isAdmin),
      },
      ownedPluginIds: ownedOrders.map((o) => String(o.plugin_id)),
      storeOrigin: resolveRequestOrigin(req),
      syncedAt: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message || 'Unable to sync account.' });
  }
});

// Mount all core marketplace endpoints under /api/v1/* as well
v1.use('/', (req, res, next) => getLegacyApis()(req, res, next));

module.exports = v1;
