const fs = require('node:fs');
const path = require('node:path');
const db = require('../../lib/db');
const { SCHEMA_SQL } = require('../../migrations/021_add_import_studio');

let schemaReady = false;

function ensureSchema(targetDb = db) {
  if (targetDb === db && schemaReady) return;
  targetDb.exec(SCHEMA_SQL);
  if (targetDb === db) schemaReady = true;
}

function resetSchemaCache() {
  schemaReady = false;
}

function getWorkspaceRoot() {
  return path.resolve(process.env.IMPORT_STUDIO_WORKSPACE || path.resolve(__dirname, '../../../workspace/acode-plugins'));
}

function getReportsDir() {
  return path.join(getWorkspaceRoot(), '_reports');
}

function getOverviewStats(targetDb = db) {
  ensureSchema(targetDb);
  const row = targetDb
    .prepare(
      `SELECT
        COUNT(*) AS totalDiscovered,
        SUM(CASE WHEN import_status = 'imported' THEN 1 ELSE 0 END) AS imported,
        SUM(CASE WHEN import_status IN ('discovered', 'queued', 'importing') THEN 1 ELSE 0 END) AS pendingImport,
        SUM(CASE WHEN import_status = 'failed' THEN 1 ELSE 0 END) AS failedImport,
        SUM(CASE WHEN import_status IN ('imported', 'failed', 'skipped') THEN 1 ELSE 0 END) AS processed,
        SUM(CASE WHEN conversion_status = 'ready' THEN 1 ELSE 0 END) AS readyForConversion,
        SUM(CASE WHEN conversion_status = 'converted' THEN 1 ELSE 0 END) AS converted,
        SUM(CASE WHEN conversion_status = 'manual_required' THEN 1 ELSE 0 END) AS manualRequired,
        SUM(CASE WHEN conversion_status = 'license_blocked' THEN 1 ELSE 0 END) AS licenseBlocked,
        SUM(CASE WHEN publish_status = 'published' THEN 1 ELSE 0 END) AS published,
        SUM(CASE WHEN publish_status = 'draft' THEN 1 ELSE 0 END) AS draft
      FROM acode_import_plugin`,
    )
    .get();

  const categories = targetDb
    .prepare(
      `SELECT category, COUNT(*) AS count
       FROM acode_import_plugin
       GROUP BY category
       ORDER BY count DESC, category ASC`,
    )
    .all();

  const licenses = targetDb
    .prepare(
      `SELECT license_name AS license, license_status AS status, COUNT(*) AS count
       FROM acode_import_plugin
       GROUP BY license_name, license_status
       ORDER BY count DESC, license_name ASC`,
    )
    .all();

  const activeJob = targetDb
    .prepare(
      `SELECT * FROM acode_import_job
       ORDER BY started_at DESC, rowid DESC
       LIMIT 1`,
    )
    .get();

  return {
    totalDiscovered: Number(row?.totalDiscovered || 0),
    imported: Number(row?.imported || 0),
    pendingImport: Number(row?.pendingImport || 0),
    failedImport: Number(row?.failedImport || 0),
    processed: Number(row?.processed || 0),
    readyForConversion: Number(row?.readyForConversion || 0),
    converted: Number(row?.converted || 0),
    manualRequired: Number(row?.manualRequired || 0),
    licenseBlocked: Number(row?.licenseBlocked || 0),
    published: Number(row?.published || 0),
    draft: Number(row?.draft || 0),
    categories,
    licenses,
    activeJob: activeJob || null,
  };
}

function listPlugins(
  { search = '', category = '', importStatus = '', conversionStatus = '', licenseStatus = '', publishStatus = '', page = 1, limit = 50 } = {},
  targetDb = db,
) {
  ensureSchema(targetDb);
  const where = [];
  const params = [];

  if (search.trim()) {
    const q = `%${search.trim().toLowerCase()}%`;
    where.push('(LOWER(id) LIKE ? OR LOWER(name) LIKE ? OR LOWER(COALESCE(author, \'\')) LIKE ? OR LOWER(COALESCE(keywords_json, \'\')) LIKE ?)');
    params.push(q, q, q, q);
  }
  if (category && category !== 'all') {
    where.push('category = ?');
    params.push(category);
  }
  if (importStatus && importStatus !== 'all') {
    where.push('import_status = ?');
    params.push(importStatus);
  }
  if (conversionStatus && conversionStatus !== 'all') {
    where.push('conversion_status = ?');
    params.push(conversionStatus);
  }
  if (licenseStatus && licenseStatus !== 'all') {
    where.push('license_status = ?');
    params.push(licenseStatus);
  }
  if (publishStatus && publishStatus !== 'all') {
    where.push('publish_status = ?');
    params.push(publishStatus);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 500);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const totalRow = targetDb.prepare(`SELECT COUNT(*) AS total FROM acode_import_plugin ${whereSql}`).get(...params);
  const items = targetDb
    .prepare(
      `SELECT * FROM acode_import_plugin ${whereSql}
       ORDER BY downloads_remote DESC, name ASC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, safeLimit, offset);

  return {
    items,
    total: Number(totalRow?.total || 0),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(Number(totalRow?.total || 0) / safeLimit)),
  };
}

function getPlugin(id, targetDb = db) {
  ensureSchema(targetDb);
  return targetDb.prepare('SELECT * FROM acode_import_plugin WHERE id = ?').get(id) || null;
}

function upsertDiscoveredPlugins(records, targetDb = db) {
  ensureSchema(targetDb);
  const stmt = targetDb.prepare(`
    INSERT INTO acode_import_plugin (
      id, name, author, author_github, repository_url, source_zip_url, source_icon_url,
      original_version, ss_version, ss_name, category, keywords_json, supported_editor,
      min_version_code, downloads_remote, votes_up_remote, license_name, license_status,
      redistribution_allowed, modification_allowed, workspace_path
    ) VALUES (
      @id, @name, @author, @author_github, @repository_url, @source_zip_url, @source_icon_url,
      @original_version, @original_version, @name, @category, @keywords_json, @supported_editor,
      @min_version_code, @downloads_remote, @votes_up_remote, @license_name, @license_status,
      @redistribution_allowed, @modification_allowed, @workspace_path
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      author = COALESCE(excluded.author, acode_import_plugin.author),
      repository_url = COALESCE(excluded.repository_url, acode_import_plugin.repository_url),
      source_zip_url = excluded.source_zip_url,
      source_icon_url = excluded.source_icon_url,
      original_version = excluded.original_version,
      category = excluded.category,
      keywords_json = excluded.keywords_json,
      supported_editor = excluded.supported_editor,
      min_version_code = excluded.min_version_code,
      downloads_remote = excluded.downloads_remote,
      votes_up_remote = excluded.votes_up_remote,
      license_name = CASE
        WHEN acode_import_plugin.license_verified_by_admin = 1 THEN acode_import_plugin.license_name
        WHEN acode_import_plugin.import_status = 'imported' THEN acode_import_plugin.license_name
        ELSE excluded.license_name
      END,
      updated_at = CURRENT_TIMESTAMP
  `);

  const runBatch = targetDb.transaction((rows) => {
    for (const r of rows) stmt.run(r);
  });
  runBatch(records);
}

const UPDATABLE_COLUMNS = new Set([
  'ss_version',
  'ss_name',
  'ss_description',
  'changelogs',
  'category',
  'keywords_json',
  'supported_editor',
  'min_version_code',
  'author',
  'author_github',
  'author_url',
  'repository_url',
  'license_name',
  'license_status',
  'copyright_notice',
  'attribution_text',
  'redistribution_allowed',
  'modification_allowed',
  'license_verified_by_admin',
  'permission_note',
  'import_status',
  'conversion_status',
  'conversion_notes',
  'publish_status',
  'original_sha256',
  'built_sha256',
  'error_message',
  'retry_count',
  'workspace_path',
  'imported_at',
  'converted_at',
  'published_at',
]);

function updatePlugin(id, patch, targetDb = db) {
  ensureSchema(targetDb);
  const entries = Object.entries(patch).filter(([k, v]) => UPDATABLE_COLUMNS.has(k) && v !== undefined);
  if (!entries.length) return getPlugin(id, targetDb);
  const sets = entries.map(([k]) => `${k} = ?`);
  sets.push('updated_at = CURRENT_TIMESTAMP');
  const values = entries.map(([, v]) => v);
  values.push(id);
  targetDb.prepare(`UPDATE acode_import_plugin SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return getPlugin(id, targetDb);
}

function createJob({ id, jobType, totalCount = 0 }, targetDb = db) {
  ensureSchema(targetDb);
  targetDb
    .prepare(
      `INSERT INTO acode_import_job (id, job_type, status, total_count, started_at)
       VALUES (?, ?, 'running', ?, CURRENT_TIMESTAMP)`,
    )
    .run(id, jobType, totalCount);
  return getJob(id, targetDb);
}

function updateJob(id, patch, targetDb = db) {
  ensureSchema(targetDb);
  const allowed = new Set(['status', 'total_count', 'processed_count', 'success_count', 'failed_count', 'skipped_count', 'current_plugin_id', 'error_summary', 'finished_at']);
  const entries = Object.entries(patch).filter(([k, v]) => allowed.has(k) && v !== undefined);
  if (!entries.length) return getJob(id, targetDb);
  const sets = entries.map(([k]) => `${k} = ?`);
  const values = entries.map(([, v]) => v);
  values.push(id);
  targetDb.prepare(`UPDATE acode_import_job SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return getJob(id, targetDb);
}

function getJob(id, targetDb = db) {
  ensureSchema(targetDb);
  return targetDb.prepare('SELECT * FROM acode_import_job WHERE id = ?').get(id) || null;
}

function listRecentJobs(limit = 15, targetDb = db) {
  ensureSchema(targetDb);
  return targetDb.prepare('SELECT * FROM acode_import_job ORDER BY started_at DESC, rowid DESC LIMIT ?').all(limit);
}

function addLog({ jobId = null, pluginId = null, level = 'info', phase, message }, targetDb = db) {
  ensureSchema(targetDb);
  targetDb
    .prepare('INSERT INTO acode_import_log (job_id, plugin_id, level, phase, message) VALUES (?, ?, ?, ?, ?)')
    .run(jobId, pluginId, level, phase, String(message || ''));
}

function listLogs({ jobId = null, pluginId = null, limit = 200 } = {}, targetDb = db) {
  ensureSchema(targetDb);
  if (pluginId) {
    return targetDb
      .prepare('SELECT * FROM acode_import_log WHERE plugin_id = ? ORDER BY id DESC LIMIT ?')
      .all(pluginId, limit);
  }
  if (jobId) {
    return targetDb
      .prepare('SELECT * FROM acode_import_log WHERE job_id = ? ORDER BY id DESC LIMIT ?')
      .all(jobId, limit);
  }
  return targetDb.prepare('SELECT * FROM acode_import_log ORDER BY id DESC LIMIT ?').all(limit);
}

function ensureDirectories() {
  fs.mkdirSync(getWorkspaceRoot(), { recursive: true });
  fs.mkdirSync(getReportsDir(), { recursive: true });
}

module.exports = {
  ensureSchema,
  resetSchemaCache,
  getWorkspaceRoot,
  getReportsDir,
  ensureDirectories,
  getOverviewStats,
  listPlugins,
  getPlugin,
  upsertDiscoveredPlugins,
  updatePlugin,
  createJob,
  updateJob,
  getJob,
  listRecentJobs,
  addLog,
  listLogs,
};
