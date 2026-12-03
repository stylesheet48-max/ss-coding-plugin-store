const fs = require('node:fs');
const path = require('node:path');
const Plugin = require('../../entities/plugin');
const { getPluginSKU } = require('../../lib/helpers');
const store = require('./store');
const workspace = require('./workspaceManager');

const DATA_PLUGINS_DIR = path.resolve(__dirname, '../../../data/plugins');
const DATA_ICONS_DIR = path.resolve(__dirname, '../../../data/icons');

function buildStoreDescription(row, licenseReport) {
  const base = String(row.ss_description || `${row.ss_name || row.name} extension for SS Coding IDE.`).trim();
  const attributionLine = licenseReport?.attributionText || row.attribution_text || '';
  if (!attributionLine || base.includes(attributionLine)) return base;
  return `${base}\n\n---\n### Attribution & License\n${attributionLine}`;
}

function previewListing(id, targetDb) {
  const row = store.getPlugin(id, targetDb);
  if (!row) throw new Error('Plugin not found');

  const workspaceDir = workspace.resolvePluginWorkspace(id);
  const licenseFile = path.join(workspaceDir, 'license-report.json');
  const licenseReport = fs.existsSync(licenseFile) ? JSON.parse(fs.readFileSync(licenseFile, 'utf8')) : null;
  const validation = workspace.validateWorkingPackage(id, targetDb);
  const distZip = path.join(workspaceDir, 'dist', `${id}.zip`);
  const iconExists =
    fs.existsSync(path.join(workspaceDir, 'sscoding', 'icon.png')) ||
    fs.existsSync(path.join(workspaceDir, 'sscoding', 'src', 'icon.png')) ||
    fs.existsSync(path.join(workspaceDir, 'original', 'icon.png'));

  return {
    id: row.id,
    name: row.ss_name || row.name,
    version: row.ss_version || row.original_version,
    description: buildStoreDescription(row, licenseReport),
    changelogs: row.changelogs || '',
    category: row.category,
    keywords: row.keywords_json ? JSON.parse(row.keywords_json) : [],
    license: row.license_name,
    licenseStatus: row.license_status,
    attribution: licenseReport?.attributionText || row.attribution_text,
    originalAuthor: row.author,
    repository: row.repository_url,
    supportedEditor: row.supported_editor,
    minVersionCode: row.min_version_code,
    sha256: row.built_sha256 || row.original_sha256,
    hasBuiltZip: fs.existsSync(distZip),
    hasIcon: iconExists,
    validation,
    publishStatus: row.publish_status,
  };
}

function saveDraft(id, fields = {}, targetDb) {
  if (Object.keys(fields).length) {
    workspace.updateMetadataFields(id, fields, targetDb);
  }
  return store.updatePlugin(id, { publish_status: 'draft' }, targetDb);
}

async function publishToStore(id, { adminUserId, dataPluginsDir = DATA_PLUGINS_DIR, dataIconsDir = DATA_ICONS_DIR, targetDb } = {}) {
  const row = store.getPlugin(id, targetDb);
  if (!row) throw new Error('Plugin not found');
  if (row.license_status === 'review_only' && !row.license_verified_by_admin) {
    throw new Error('Cannot publish plugin with unverified/restrictive license. Verify license or obtain author permission first.');
  }

  const workspaceDir = workspace.resolvePluginWorkspace(id);
  const distZip = path.join(workspaceDir, 'dist', `${id}.zip`);
  let builtSha = row.built_sha256;
  if (!fs.existsSync(distZip)) {
    const built = await workspace.buildWorkingZip(id, targetDb);
    builtSha = built.sha256;
  } else {
    const validation = workspace.validateWorkingPackage(id, targetDb);
    if (!validation.valid) {
      throw new Error(`Package validation failed: ${validation.checks.filter((c) => !c.ok).map((c) => c.name).join(', ')}`);
    }
  }

  const ssIcon = fs.existsSync(path.join(workspaceDir, 'sscoding', 'icon.png'))
    ? path.join(workspaceDir, 'sscoding', 'icon.png')
    : fs.existsSync(path.join(workspaceDir, 'sscoding', 'src', 'icon.png'))
      ? path.join(workspaceDir, 'sscoding', 'src', 'icon.png')
      : path.join(workspaceDir, 'original', 'icon.png');

  fs.mkdirSync(dataPluginsDir, { recursive: true });
  fs.mkdirSync(dataIconsDir, { recursive: true });
  fs.copyFileSync(distZip, path.join(dataPluginsDir, `${id}.zip`));
  if (ssIcon && fs.existsSync(ssIcon)) {
    fs.copyFileSync(ssIcon, path.join(dataIconsDir, `${id}.png`));
  }

  const licenseFile = path.join(workspaceDir, 'license-report.json');
  const licenseReport = fs.existsSync(licenseFile) ? JSON.parse(fs.readFileSync(licenseFile, 'utf8')) : null;
  const ssManifestPath = path.join(workspaceDir, 'sscoding', 'src', 'plugin.json');
  const ssManifest = fs.existsSync(ssManifestPath) ? JSON.parse(fs.readFileSync(ssManifestPath, 'utf8')) : {};

  const sku = getPluginSKU(id);
  const name = row.ss_name || ssManifest.name || row.name;
  const version = row.ss_version || ssManifest.version || row.original_version || '1.0.0';
  const description = buildStoreDescription(row, licenseReport);
  const contributors = ssManifest.contributors
    ? JSON.stringify(ssManifest.contributors)
    : JSON.stringify([{ name: row.author || 'Original Author', github: row.author_github || undefined }]);

  const existing = await Plugin.get([Plugin.ID], [Plugin.ID, id]);
  const commonFields = [
    [Plugin.NAME, name],
    [Plugin.VERSION, version],
    [Plugin.DESCRIPTION, description],
    [Plugin.LICENSE, row.license_name || 'MIT'],
    [Plugin.MIN_VERSION_CODE, Number(row.min_version_code ?? -1)],
    [Plugin.SUPPORTED_EDITOR, ['ace', 'cm', 'all'].includes(row.supported_editor) ? row.supported_editor : 'cm'],
    [Plugin.STATUS, Plugin.STATUS_APPROVED],
    [Plugin.CONTRIBUTORS, contributors],
  ];
  if (row.keywords_json) commonFields.push([Plugin.KEYWORDS, row.keywords_json]);
  if (row.repository_url) commonFields.push([Plugin.REPOSITORY, row.repository_url]);
  if (row.changelogs) commonFields.push([Plugin.CHANGELOGS, row.changelogs]);

  if (existing.length) {
    await Plugin.update(commonFields, [Plugin.ID, id]);
  } else {
    const insertCols = [
      [Plugin.ID, id],
      [Plugin.SKU, sku],
      [Plugin.PRICE, 0],
      [Plugin.USER_ID, adminUserId || 1],
      ...commonFields,
    ];
    await Plugin.insert(...insertCols);
  }

  try {
    const destZip = path.join(dataPluginsDir, `${id}.zip`);
    const packageSize = fs.existsSync(destZip) ? fs.statSync(destZip).size : 0;
    const pluginCols = targetDb.prepare('PRAGMA table_info(plugin)').all().map((c) => c.name);
    if (pluginCols.includes('sha256') && pluginCols.includes('package_size')) {
      targetDb.prepare('UPDATE plugin SET sha256 = ?, package_size = ? WHERE id = ?').run(builtSha || null, packageSize, id);
    }
  } catch {
    // Migration 022 columns may not exist in older isolated test schemas.
  }

  const updated = store.updatePlugin(
    id,
    {
      publish_status: 'published',
      built_sha256: builtSha,
      published_at: new Date().toISOString(),
    },
    targetDb,
  );
  store.addLog({ pluginId: id, level: 'info', phase: 'publish', message: `Published ${id}@${version} to SS Coding Store (sha256=${builtSha?.slice(0, 12)})` }, targetDb);
  return { plugin: updated, sha256: builtSha };
}

async function unpublishFromStore(id, { targetDb } = {}) {
  const row = store.getPlugin(id, targetDb);
  if (!row) throw new Error('Plugin not found');

  const existing = await Plugin.get([Plugin.ID], [Plugin.ID, id]);
  if (existing.length) {
    await Plugin.update([[Plugin.STATUS, Plugin.STATUS_PENDING]], [Plugin.ID, id]);
  }
  const updated = store.updatePlugin(id, { publish_status: 'unpublished' }, targetDb);
  store.addLog({ pluginId: id, level: 'info', phase: 'publish', message: `Unpublished ${id} from SS Coding Store` }, targetDb);
  return updated;
}

module.exports = {
  previewListing,
  saveDraft,
  publishToStore,
  unpublishFromStore,
};
