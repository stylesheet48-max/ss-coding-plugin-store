const fs = require('node:fs');
const path = require('node:path');
const { Router } = require('express');
const catalogDiscovery = require('../lib/importStudio/catalogDiscovery');
const importRunner = require('../lib/importStudio/importRunner');
const { classifyLicense, analyzePluginLicense } = require('../lib/importStudio/licenseAnalyzer');
const { analyzePluginCompatibility } = require('../lib/importStudio/pluginAnalyzer');
const publisher = require('../lib/importStudio/publisher');
const store = require('../lib/importStudio/store');
const workspace = require('../lib/importStudio/workspaceManager');

const router = Router();

router.get('/overview', (_req, res) => {
  try {
    const stats = store.getOverviewStats();
    const recentJobs = store.listRecentJobs(10);
    const recentLogs = store.listLogs({ limit: 50 });
    res.json({ stats, recentJobs, recentLogs });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/plugins', (req, res) => {
  try {
    const result = store.listPlugins({
      search: String(req.query.search || ''),
      category: String(req.query.category || ''),
      importStatus: String(req.query.importStatus || ''),
      conversionStatus: String(req.query.conversionStatus || ''),
      licenseStatus: String(req.query.licenseStatus || ''),
      publishStatus: String(req.query.publishStatus || ''),
      page: Number(req.query.page || 1),
      limit: Number(req.query.limit || 50),
    });
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/discover', async (_req, res) => {
  try {
    const report = await catalogDiscovery.discoverFreePlugins();
    importRunner.generateSummaryReports();
    res.json({ stats: store.getOverviewStats(), report });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/jobs/import', async (req, res) => {
  try {
    const mode = ['all', 'resume_failed', 'selected'].includes(req.body?.mode) ? req.body.mode : 'all';
    const pluginIds = Array.isArray(req.body?.pluginIds) ? req.body.pluginIds.filter((x) => catalogDiscovery.isSafePluginId(x)) : undefined;
    const job = await importRunner.startBackgroundImportJob({ jobType: mode === 'resume_failed' ? 'resume_failed' : 'import_all', pluginIds });
    res.json({ job });
  } catch (error) {
    res.status(409).json({ error: error.message });
  }
});

router.get('/jobs/:id', (req, res) => {
  try {
    const job = store.getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const logs = store.listLogs({ jobId: job.id, limit: 100 });
    res.json({ job, logs, stats: store.getOverviewStats() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/batch-convert', async (req, res) => {
  try {
    const pluginIds = Array.isArray(req.body?.pluginIds) ? req.body.pluginIds.filter((x) => catalogDiscovery.isSafePluginId(x)) : undefined;
    const result = await importRunner.runBatchConvertPermissive({ pluginIds });
    res.json({ stats: store.getOverviewStats(), ...result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/reports', (_req, res) => {
  try {
    const generated = importRunner.generateSummaryReports();
    const reportsDir = store.getReportsDir();
    const readReport = (name) => {
      const p = path.join(reportsDir, name);
      return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
    };
    res.json({
      generated,
      catalogInventory: readReport('catalog-inventory.json'),
      importSummary: readReport('import-summary.json'),
      licenseReport: readReport('license-attribution-report.json'),
      failedReport: readReport('failed-conversion-report.json'),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/plugins/:id', (req, res) => {
  try {
    const { id } = req.params;
    const row = store.getPlugin(id);
    if (!row) return res.status(404).json({ error: 'Plugin not found' });

    const workspaceDir = workspace.resolvePluginWorkspace(id);
    const readJson = (file) => {
      const p = path.join(workspaceDir, file);
      return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
    };

    const originalFiles = workspace.listWorkspaceFiles(id, 'original');
    const sscodingFiles = workspace.listWorkspaceFiles(id, 'sscoding');
    const logs = store.listLogs({ pluginId: id, limit: 50 });

    res.json({
      plugin: row,
      originalFiles,
      sscodingFiles,
      licenseReport: readJson('license-report.json'),
      conversionReport: readJson('conversion-report.json'),
      validationReport: readJson('validation-report.json'),
      metadata: readJson('metadata.json'),
      hasBuiltZip: fs.existsSync(path.join(workspaceDir, 'dist', `${id}.zip`)),
      hasIcon:
        fs.existsSync(path.join(workspaceDir, 'sscoding', 'icon.png')) ||
        fs.existsSync(path.join(workspaceDir, 'sscoding', 'src', 'icon.png')) ||
        fs.existsSync(path.join(workspaceDir, 'original', 'icon.png')),
      logs,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/plugins/:id/icon', (req, res) => {
  try {
    const workspaceDir = workspace.resolvePluginWorkspace(req.params.id);
    const candidates = [
      path.join(workspaceDir, 'sscoding', 'icon.png'),
      path.join(workspaceDir, 'sscoding', 'src', 'icon.png'),
      path.join(workspaceDir, 'original', 'icon.png'),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) return res.status(404).send('No icon');
    res.sendFile(found);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/plugins/:id/file', (req, res) => {
  try {
    const area = req.query.area === 'original' ? 'original' : 'sscoding';
    const filePath = String(req.query.path || '');
    res.json(workspace.readWorkspaceFile(req.params.id, area, filePath));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put('/plugins/:id/file', (req, res) => {
  try {
    const { path: filePath, content } = req.body || {};
    const saved = workspace.saveWorkingFile(req.params.id, filePath, content);
    res.json({ saved, plugin: store.getPlugin(req.params.id) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/plugins/:id/diff', (req, res) => {
  try {
    res.json(workspace.diffWorkspaceFile(req.params.id, String(req.query.path || '')));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put('/plugins/:id/metadata', (req, res) => {
  try {
    const updated = workspace.updateMetadataFields(req.params.id, req.body || {});
    res.json({ plugin: updated });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/plugins/:id/icon', (req, res) => {
  try {
    const file = req.files?.icon;
    if (!file?.data) return res.status(400).json({ error: 'Icon file upload required' });
    const result = workspace.updateWorkingIcon(req.params.id, file.data);
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/plugins/:id/license-verify', (req, res) => {
  try {
    const { id } = req.params;
    const row = store.getPlugin(id);
    if (!row) return res.status(404).json({ error: 'Plugin not found' });

    const { licenseName, permissionNote, verified } = req.body || {};
    const classified = classifyLicense(licenseName || row.license_name);
    const isVerified = Boolean(verified);

    const updated = store.updatePlugin(id, {
      license_name: classified.licenseName,
      license_status: isVerified && classified.licenseStatus === 'review_only' ? 'permissive' : classified.licenseStatus,
      license_verified_by_admin: isVerified ? 1 : 0,
      permission_note: typeof permissionNote === 'string' ? permissionNote : row.permission_note,
      redistribution_allowed: isVerified || classified.redistributionAllowed ? 1 : 0,
      modification_allowed: isVerified || classified.modificationAllowed ? 1 : 0,
    });

    const workspaceDir = workspace.resolvePluginWorkspace(id);
    const origSrc = path.join(workspaceDir, 'original', 'src');
    const origManifestPath = path.join(workspaceDir, 'original', 'plugin.json');
    if (fs.existsSync(origManifestPath)) {
      const origManifest = JSON.parse(fs.readFileSync(origManifestPath, 'utf8'));
      const licenseReport = analyzePluginLicense({ apiLicense: updated.license_name, manifest: origManifest, srcDir: origSrc, workspaceDir, repositoryUrl: updated.repository_url });
      const compat = analyzePluginCompatibility({ pluginRow: updated, manifest: origManifest, srcDir: origSrc, workspaceDir, licenseReport });
      store.updatePlugin(id, { conversion_status: compat.conversionStatus, conversion_notes: compat.manualReasons.length ? compat.manualReasons.join(' | ') : compat.recommendation });
    }

    store.addLog({ pluginId: id, level: 'info', phase: 'license', message: `License verification updated: ${classified.licenseName} (verified=${isVerified})` });
    res.json({ plugin: store.getPlugin(id) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/plugins/:id/import', async (req, res) => {
  try {
    const result = await importRunner.importSinglePlugin(req.params.id);
    res.json({ ...result, stats: store.getOverviewStats() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/plugins/:id/convert', async (req, res) => {
  try {
    const allowManualOverride = Boolean(req.body?.allowManualOverride);
    const result = await workspace.convertPluginToSSCoding(req.params.id, { allowManualOverride });
    res.json({ ...result, plugin: store.getPlugin(req.params.id), stats: store.getOverviewStats() });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/plugins/:id/validate', (req, res) => {
  try {
    const validation = workspace.validateWorkingPackage(req.params.id);
    res.json({ validation });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/plugins/:id/build', async (req, res) => {
  try {
    const built = await workspace.buildWorkingZip(req.params.id);
    res.json({ built, plugin: store.getPlugin(req.params.id) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/plugins/:id/download-built', (req, res) => {
  try {
    const workspaceDir = workspace.resolvePluginWorkspace(req.params.id);
    const distZip = path.join(workspaceDir, 'dist', `${req.params.id}.zip`);
    if (!fs.existsSync(distZip)) return res.status(404).json({ error: 'Built package not found yet' });
    res.download(distZip, `${req.params.id}-sscoding.zip`);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/plugins/:id/preview', (req, res) => {
  try {
    res.json(publisher.previewListing(req.params.id));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/plugins/:id/draft', (req, res) => {
  try {
    const plugin = publisher.saveDraft(req.params.id, req.body || {});
    res.json({ plugin, stats: store.getOverviewStats() });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/plugins/:id/publish', async (req, res) => {
  try {
    const result = await publisher.publishToStore(req.params.id, { adminUserId: req.adminUser?.id });
    res.json({ ...result, stats: store.getOverviewStats() });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/plugins/:id/unpublish', async (req, res) => {
  try {
    const plugin = await publisher.unpublishFromStore(req.params.id);
    res.json({ plugin, stats: store.getOverviewStats() });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
