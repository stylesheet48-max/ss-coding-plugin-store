const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { fileInDir } = require('./pluginScanner');
const { getPublicOrigin } = require('./publicMetadata');

const DEFAULT_DATA_PLUGINS_DIR = path.resolve(__dirname, '../../data/plugins');
const digestCache = new Map();

/**
 * Compute or return cached SHA-256 and byte size for a stored plugin ZIP.
 * Safe against path traversal via `fileInDir`.
 * @param {string} pluginId
 * @param {string} [pluginsDir]
 * @returns {{ sha256: string | null, packageSize: number, filePath: string | null }}
 */
function getPluginPackageStats(pluginId, pluginsDir = DEFAULT_DATA_PLUGINS_DIR) {
  if (!pluginId || typeof pluginId !== 'string') {
    return { sha256: null, packageSize: 0, filePath: null };
  }

  let filePath;
  try {
    filePath = fileInDir(pluginsDir, `${pluginId}.zip`);
  } catch {
    return { sha256: null, packageSize: 0, filePath: null };
  }

  if (!fs.existsSync(filePath)) {
    return { sha256: null, packageSize: 0, filePath: null };
  }

  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    return { sha256: null, packageSize: 0, filePath: null };
  }

  const cached = digestCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return { sha256: cached.sha256, packageSize: stat.size, filePath };
  }

  const buf = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  digestCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, sha256 });

  return { sha256, packageSize: stat.size, filePath };
}

/**
 * Build a clear human-readable permissions summary for the Android install prompt.
 * @param {object} plugin
 * @returns {string}
 */
function buildPermissionsSummary(plugin) {
  const editor = plugin?.supported_editor || 'cm';
  const minVc = Number(plugin?.min_version_code ?? -1);
  const parts = [
    'Runs JavaScript inside the SS Coding workspace runtime',
    'Accesses editor buffers, UI panels, commands, and opened files when invoked',
  ];
  if (editor === 'ace') {
    parts.push('Targets legacy Ace editor APIs (may have limited compatibility with CodeMirror 6)');
  }
  if (minVc > 0) {
    parts.push(`Requires SS Coding versionCode >= ${minVc}`);
  }
  return parts.join('. ') + '.';
}

/**
 * Enrich a public plugin row with canonical v1 API URLs, checksum, and compatibility info.
 * @param {object} row
 * @param {{ origin?: string, pluginsDir?: string }} [options]
 */
function enrichPluginMetadata(row, { origin = getPublicOrigin(), pluginsDir = DEFAULT_DATA_PLUGINS_DIR } = {}) {
  if (!row || !row.id) return row;

  const stats = getPluginPackageStats(row.id, pluginsDir);
  const encodedId = encodeURIComponent(row.id);
  const supportedEditor = row.supported_editor || 'cm';
  const minVersionCode = Number(row.min_version_code ?? -1);
  const metaUrl = `${origin}/api/v1/plugin/${encodedId}`;
  const downloadUrl = `${origin}/api/v1/plugin/download/${encodedId}`;

  return {
    ...row,
    sha256: row.sha256 || stats.sha256 || null,
    package_size: Number(row.package_size || stats.packageSize || 0),
    icon_url: `${origin}/plugin-icon/${encodedId}`,
    meta_url: metaUrl,
    download_url: downloadUrl,
    permissions_summary: buildPermissionsSummary(row),
    compatibility: {
      editor: supportedEditor,
      compatible_editors: supportedEditor === 'all' ? ['cm', 'ace'] : [supportedEditor],
      min_version_code: minVersionCode,
    },
    install_deep_link: `sscoding://plugin/install?id=${encodedId}&meta=${encodeURIComponent(metaUrl)}&source=${encodeURIComponent(downloadUrl)}`,
  };
}

module.exports = {
  getPluginPackageStats,
  buildPermissionsSummary,
  enrichPluginMetadata,
};
