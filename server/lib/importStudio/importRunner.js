const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { discoverFreePlugins } = require('./catalogDiscovery');
const { analyzePluginLicense } = require('./licenseAnalyzer');
const { analyzePluginCompatibility } = require('./pluginAnalyzer');
const store = require('./store');
const workspace = require('./workspaceManager');

const activeJobs = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function downloadBufferWithRetry(url, { fetchImpl = fetch, maxRetries = 4, baseDelayMs = 600 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchImpl(url, {
        headers: {
          'User-Agent': 'sscoding-plugin-store-import-studio/1.0',
        },
      });
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        const waitMs = Math.max(retryAfter * 1000, baseDelayMs * 2 ** attempt);
        lastError = new Error(`HTTP ${res.status} downloading ${url}`);
        if (attempt < maxRetries) {
          await sleep(Math.min(waitMs, 15000));
          continue;
        }
        throw lastError;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} downloading ${url}`);
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < maxRetries) {
        await sleep(Math.min(baseDelayMs * 2 ** attempt, 10000));
        continue;
      }
    }
  }
  throw lastError;
}

async function importSinglePlugin(id, { fetchImpl = fetch, jobId = null, targetDb } = {}) {
  const row = store.getPlugin(id, targetDb);
  if (!row) throw new Error(`Unknown plugin ID: ${id}`);

  store.updatePlugin(id, { import_status: 'importing', error_message: null }, targetDb);
  try {
    const zipBuffer = await downloadBufferWithRetry(row.source_zip_url, { fetchImpl });
    const extracted = await workspace.extractOriginalZip(id, zipBuffer);

    const licenseReport = analyzePluginLicense({
      apiLicense: row.license_name,
      manifest: extracted.manifest,
      srcDir: extracted.srcDir,
      workspaceDir: extracted.workspaceDir,
      repositoryUrl: extracted.manifest.repository || row.repository_url,
    });

    const mergedRow = {
      ...row,
      license_name: row.license_verified_by_admin ? row.license_name : licenseReport.licenseName,
      license_status: row.license_verified_by_admin ? row.license_status : licenseReport.licenseStatus,
    };

    const compatReport = analyzePluginCompatibility({
      pluginRow: mergedRow,
      manifest: extracted.manifest,
      srcDir: extracted.srcDir,
      workspaceDir: extracted.workspaceDir,
      licenseReport,
    });

    const metadata = {
      id,
      name: extracted.manifest.name || row.name,
      originalVersion: extracted.manifest.version || row.original_version,
      author: licenseReport.originalAuthor,
      authorGithub: licenseReport.authorGithub,
      repositoryUrl: licenseReport.repositoryUrl,
      sourceZipUrl: row.source_zip_url,
      originalSha256: extracted.originalSha256,
      supportedEditor: extracted.manifest.supported_editor || row.supported_editor,
      minVersionCode: compatReport.minVersionCode,
      downloadsRemote: row.downloads_remote,
      importedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(extracted.workspaceDir, 'metadata.json'), JSON.stringify(metadata, null, 2));

    const updated = store.updatePlugin(
      id,
      {
        import_status: 'imported',
        ss_name: extracted.manifest.name || row.name,
        ss_version: extracted.manifest.version || row.original_version,
        ss_description: extracted.readmeText || row.ss_description || '',
        changelogs: extracted.changelogText || row.changelogs || '',
        author: licenseReport.originalAuthor,
        author_github: licenseReport.authorGithub || row.author_github,
        author_url: licenseReport.authorUrl || row.author_url,
        repository_url: licenseReport.repositoryUrl || row.repository_url,
        license_name: row.license_verified_by_admin ? row.license_name : licenseReport.licenseName,
        license_status: row.license_verified_by_admin ? row.license_status : licenseReport.licenseStatus,
        copyright_notice: licenseReport.copyrightNotice,
        attribution_text: licenseReport.attributionText,
        redistribution_allowed: row.license_verified_by_admin ? 1 : licenseReport.redistributionAllowed ? 1 : 0,
        modification_allowed: row.license_verified_by_admin ? 1 : licenseReport.modificationAllowed ? 1 : 0,
        min_version_code: compatReport.minVersionCode,
        conversion_status: compatReport.conversionStatus,
        conversion_notes: compatReport.manualReasons.length ? compatReport.manualReasons.join(' | ') : compatReport.recommendation,
        original_sha256: extracted.originalSha256,
        error_message: null,
        imported_at: new Date().toISOString(),
      },
      targetDb,
    );

    if (targetDb !== null) {
      store.addLog({ jobId, pluginId: id, level: 'info', phase: 'import', message: `Imported ${id}@${updated.original_version} (${updated.license_name} / ${updated.conversion_status})` }, targetDb);
    }
    return { ok: true, plugin: updated, licenseReport, compatReport };
  } catch (error) {
    const nextRetry = Number(row.retry_count || 0) + 1;
    store.updatePlugin(
      id,
      {
        import_status: 'failed',
        error_message: error.message,
        retry_count: nextRetry,
      },
      targetDb,
    );
    if (targetDb !== null) {
      store.addLog({ jobId, pluginId: id, level: 'error', phase: 'import', message: `Failed importing ${id}: ${error.message}` }, targetDb);
    }
    return { ok: false, id, error: error.message };
  }
}

async function runImportBatch({ jobType = 'import_all', pluginIds, concurrency = 3, fetchImpl = fetch, targetDb } = {}) {
  store.ensureDirectories();
  const jobId = crypto.randomUUID();
  const rows = pluginIds?.length
    ? pluginIds.map((id) => store.getPlugin(id, targetDb)).filter(Boolean)
    : store
        .listPlugins(
          {
            importStatus: jobType === 'resume_failed' ? 'failed' : undefined,
            limit: 1000,
          },
          targetDb,
        )
        .items.filter((r) => (jobType === 'resume_failed' ? r.import_status === 'failed' || r.import_status === 'importing' : r.import_status !== 'imported'));

  store.createJob({ id: jobId, jobType, totalCount: rows.length }, targetDb);

  const execute = async () => {
    let processed = 0;
    let success = 0;
    let failed = 0;
    const failures = [];
    const queue = [...rows];

    async function worker() {
      while (queue.length > 0) {
        const next = queue.shift();
        if (!next) break;
        store.updateJob(jobId, { current_plugin_id: next.id }, targetDb);
        const res = await importSinglePlugin(next.id, { fetchImpl, jobId, targetDb });
        processed++;
        if (res.ok) success++;
        else {
          failed++;
          failures.push({ id: next.id, error: res.error });
        }
        store.updateJob(
          jobId,
          {
            processed_count: processed,
            success_count: success,
            failed_count: failed,
          },
          targetDb,
        );
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, rows.length)) }, () => worker());
    await Promise.all(workers);

    const summaryReport = generateSummaryReports(targetDb);
    store.updateJob(
      jobId,
      {
        status: 'completed',
        current_plugin_id: null,
        finished_at: new Date().toISOString(),
        error_summary: failures.length ? `${failures.length} plugins failed` : null,
      },
      targetDb,
    );
    return { job: store.getJob(jobId, targetDb), failures, summaryReport };
  };

  return { jobId, execute };
}

function startBackgroundImportJob(options) {
  const running = [...activeJobs.values()].find((j) => j.status === 'running');
  if (running) {
    throw new Error(`Another import/conversion job (${running.id}) is already running`);
  }
  return runImportBatch(options).then(({ jobId, execute }) => {
    const tracker = { id: jobId, status: 'running' };
    activeJobs.set(jobId, tracker);
    execute()
      .then(() => {
        tracker.status = 'completed';
      })
      .catch((err) => {
        tracker.status = 'failed';
        store.updateJob(jobId, { status: 'failed', error_summary: err.message, finished_at: new Date().toISOString() }, options?.targetDb);
      });
    return store.getJob(jobId, options?.targetDb);
  });
}

async function runBatchConvertPermissive({ pluginIds, targetDb } = {}) {
  const candidates = pluginIds?.length
    ? pluginIds.map((id) => store.getPlugin(id, targetDb)).filter(Boolean)
    : store.listPlugins({ importStatus: 'imported', conversionStatus: 'ready', limit: 1000 }, targetDb).items;

  const permissiveSet = new Set(['MIT', 'Apache-2.0', 'BSD-3-Clause']);
  const jobId = crypto.randomUUID();
  store.createJob({ id: jobId, jobType: 'convert_batch', totalCount: candidates.length }, targetDb);

  let processed = 0;
  let success = 0;
  let failed = 0;
  let skipped = 0;
  const results = [];

  for (const row of candidates) {
    store.updateJob(jobId, { current_plugin_id: row.id }, targetDb);
    const hasPermissive = permissiveSet.has(row.license_name) || Boolean(row.license_verified_by_admin);
    if (!hasPermissive) {
      skipped++;
      processed++;
      store.addLog({ jobId, pluginId: row.id, level: 'warn', phase: 'convert', message: `Skipped batch conversion for ${row.id}: license ${row.license_name} (${row.license_status})` }, targetDb);
      results.push({ id: row.id, status: 'skipped_license', license: row.license_name });
      store.updateJob(jobId, { processed_count: processed, skipped_count: skipped }, targetDb);
      continue;
    }

    try {
      const outcome = await workspace.convertPluginToSSCoding(row.id, { targetDb });
      processed++;
      if (outcome.status === 'converted') {
        success++;
        store.addLog({ jobId, pluginId: row.id, level: 'info', phase: 'convert', message: `Converted ${row.id} cleanly (sha256=${outcome.built.sha256.slice(0, 12)})` }, targetDb);
      } else {
        skipped++;
        store.addLog({ jobId, pluginId: row.id, level: 'warn', phase: 'convert', message: `Conversion held (${outcome.status}) for ${row.id}` }, targetDb);
      }
      results.push({ id: row.id, status: outcome.status });
    } catch (err) {
      processed++;
      failed++;
      store.addLog({ jobId, pluginId: row.id, level: 'error', phase: 'convert', message: `Conversion error for ${row.id}: ${err.message}` }, targetDb);
      results.push({ id: row.id, status: 'error', error: err.message });
    }
    store.updateJob(jobId, { processed_count: processed, success_count: success, failed_count: failed, skipped_count: skipped }, targetDb);
  }

  generateSummaryReports(targetDb);
  store.updateJob(jobId, { status: 'completed', current_plugin_id: null, finished_at: new Date().toISOString() }, targetDb);
  return { job: store.getJob(jobId, targetDb), results };
}

function generateSummaryReports(targetDb) {
  store.ensureDirectories();
  const stats = store.getOverviewStats(targetDb);
  const all = store.listPlugins({ limit: 1000 }, targetDb).items;

  const failedList = all
    .filter((p) => p.import_status === 'failed' || p.conversion_status === 'manual_required' || p.conversion_status === 'license_blocked')
    .map((p) => ({
      id: p.id,
      name: p.name,
      importStatus: p.import_status,
      conversionStatus: p.conversion_status,
      licenseName: p.license_name,
      licenseStatus: p.license_status,
      errorMessage: p.error_message,
      notes: p.conversion_notes,
    }));

  const licenseReport = {
    generatedAt: new Date().toISOString(),
    totals: stats.licenses,
    plugins: all.map((p) => ({
      id: p.id,
      name: p.name,
      license: p.license_name,
      licenseStatus: p.license_status,
      author: p.author,
      repository: p.repository_url,
      copyright: p.copyright_notice,
      redistributionAllowed: Boolean(p.redistribution_allowed),
      modificationAllowed: Boolean(p.modification_allowed),
      verifiedByAdmin: Boolean(p.license_verified_by_admin),
    })),
  };

  const importSummary = {
    generatedAt: new Date().toISOString(),
    counts: stats,
    failedOrManualPlugins: failedList,
  };

  fs.writeFileSync(path.join(store.getReportsDir(), 'import-summary.json'), JSON.stringify(importSummary, null, 2));
  fs.writeFileSync(path.join(store.getReportsDir(), 'license-attribution-report.json'), JSON.stringify(licenseReport, null, 2));
  fs.writeFileSync(path.join(store.getReportsDir(), 'failed-conversion-report.json'), JSON.stringify(failedList, null, 2));
  return { stats, failedCount: failedList.length };
}

module.exports = {
  discoverFreePlugins,
  importSinglePlugin,
  runImportBatch,
  startBackgroundImportJob,
  runBatchConvertPermissive,
  generateSummaryReports,
};
